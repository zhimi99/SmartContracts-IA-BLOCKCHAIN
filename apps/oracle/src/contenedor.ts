import { createServer, type Server } from "node:http";
import type { Worker } from "bullmq";
import { Redis } from "ioredis";
import pg from "pg";
import { type Logger, pino } from "pino";
import { createPublicClient, createWalletClient, defineChain, http, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { AtestarDocumento } from "./application/atestar-documento.js";
import type { DependenciasOraculo } from "./application/dependencias.js";
import { RevocarAtestacion } from "./application/revocar-atestacion.js";
import type { Configuracion } from "./config.js";
import { PoliticaOraculo } from "./domain/politica.js";
import type { Reloj } from "./domain/puertos.js";
import { type CasosOraculo, crearTrabajador, PublicadorBullmq } from "./infrastructure/cola/bullmq.js";
import { VerificadorEip712 } from "./infrastructure/firma/verificador-eip712.js";
import { LedgerEas } from "./infrastructure/ledger/ledger-eas.js";
import { aplicarMigraciones } from "./infrastructure/persistencia/migraciones.js";
import { RepositorioAtestacionesPg } from "./infrastructure/persistencia/repositorio-pg.js";

export interface Oraculo {
  readonly trabajador: Worker;
  readonly casos: CasosOraculo;
  readonly cuenta: `0x${string}`;
  iniciar(): Promise<void>;
  detener(): Promise<void>;
}

const relojDelSistema: Reloj = { ahora: () => new Date() };

/** Raíz de composición: el único lugar que conoce todos los adaptadores. */
export function crearOraculo(config: Configuracion, reloj: Reloj = relojDelSistema): Oraculo {
  const registro: Logger = pino({ name: "oraculo", level: config.nivelRegistro });
  const cadena = defineChain({
    id: config.chainId,
    name: `gobernanza-${config.chainId}`,
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [config.rpcUrl] } },
  });
  const transporte = http(config.rpcUrl);
  const cuenta = privateKeyToAccount(config.clavePrivada);
  const publico = createPublicClient({
    chain: cadena,
    transport: transporte,
    pollingInterval: 500,
  }) as PublicClient;
  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 5 });
  // BullMQ en ESM necesita la instancia de ioredis; él duplica las conexiones bloqueantes que use.
  const conexion = new Redis(config.redisUrl, { maxRetriesPerRequest: null });
  const publicador = new PublicadorBullmq(conexion, reloj);

  const dependencias: DependenciasOraculo = {
    verificador: new VerificadorEip712(config.chainId),
    politica: new PoliticaOraculo({
      firmantesAutorizados: config.firmantesIdp,
      administradoresAutorizados: config.administradores,
      antiguedadMaximaSegundos: config.antiguedadMaximaSegundos,
      toleranciaFuturoSegundos: config.toleranciaFuturoSegundos,
      plazoRevisionSegundos: config.plazoRevisionSegundos,
      vigenciaDias: config.vigenciaDias,
    }),
    ledger: new LedgerEas({
      publico,
      billetera: createWalletClient({ chain: cadena, transport: transporte, account: cuenta }),
      cuenta,
      cadena,
      eas: config.eas,
      esquema: config.esquemaDocumento,
      esperaConfirmacionMs: config.esperaConfirmacionMs,
    }),
    repositorio: new RepositorioAtestacionesPg(pool),
    publicador,
    reloj,
  };
  const casos: CasosOraculo = {
    atestar: new AtestarDocumento(dependencias),
    revocar: new RevocarAtestacion(dependencias),
  };
  const trabajador = crearTrabajador(conexion, casos, registro);
  let servidor: Server | undefined;

  return {
    trabajador,
    casos,
    cuenta: cuenta.address,
    async iniciar() {
      const aplicadas = await aplicarMigraciones(pool);
      if (aplicadas.length) registro.info({ aplicadas }, "migraciones aplicadas");
      servidor = servidorDeSalud(publico, pool, cuenta.address, config.chainId).listen(config.puerto);
      void trabajador.run();
      registro.info({ cuenta: cuenta.address, chainId: config.chainId }, "oráculo iniciado");
    },
    async detener() {
      await trabajador.close();
      await publicador.cerrar();
      await conexion.quit();
      await new Promise<void>((resolver) => (servidor ? servidor.close(() => resolver()) : resolver()));
      await pool.end();
      registro.info("oráculo detenido");
    },
  };
}

/** `GET /salud`: 200 si responden el nodo y PostgreSQL, 503 si no. */
function servidorDeSalud(publico: PublicClient, pool: pg.Pool, cuenta: string, chainId: number): Server {
  return createServer(async (req, res) => {
    if (req.url !== "/salud") {
      res.writeHead(404).end();
      return;
    }
    try {
      const [bloque] = await Promise.all([publico.getBlockNumber(), pool.query("SELECT 1")]);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ estado: "ok", cuenta, chainId, bloque: Number(bloque) }));
    } catch (error) {
      res.writeHead(503, { "content-type": "application/json" });
      res.end(JSON.stringify({ estado: "degradado", error: (error as Error).message }));
    }
  });
}
