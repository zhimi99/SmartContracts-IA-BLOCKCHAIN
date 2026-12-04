import { createServer, type Server } from "node:http";
import type { Worker } from "bullmq";
import { Redis } from "ioredis";
import pg from "pg";
import { type Logger, pino } from "pino";
import {
  type Account,
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  isAddressEqual,
  type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { AtestarDocumento } from "./application/atestar-documento.js";
import type { DependenciasOraculo } from "./application/dependencias.js";
import { OperarArriendo } from "./application/operar-arriendo.js";
import { RevocarAtestacion } from "./application/revocar-atestacion.js";
import type { Configuracion, ConfiguracionFirma } from "./config.js";
import { PoliticaOraculo } from "./domain/politica.js";
import type { Reloj } from "./domain/puertos.js";
import { type CasosOraculo, crearTrabajador, PublicadorBullmq } from "./infrastructure/cola/bullmq.js";
import { ClienteVault } from "./infrastructure/firma/cliente-vault.js";
import { crearCuentaVault } from "./infrastructure/firma/cuenta-vault.js";
import { VerificadorEip712 } from "./infrastructure/firma/verificador-eip712.js";
import { CuentaOraculo } from "./infrastructure/ledger/cuenta-oraculo.js";
import { LedgerLeaseManager } from "./infrastructure/ledger/ledger-arriendos.js";
import { LedgerEas } from "./infrastructure/ledger/ledger-eas.js";
import { aplicarMigraciones } from "./infrastructure/persistencia/migraciones.js";
import { RepositorioOperacionesPg } from "./infrastructure/persistencia/repositorio-operaciones-pg.js";
import { RepositorioAtestacionesPg } from "./infrastructure/persistencia/repositorio-pg.js";

export interface Oraculo {
  readonly trabajador: Worker;
  readonly casos: CasosOraculo;
  readonly cuenta: `0x${string}`;
  iniciar(): Promise<void>;
  detener(): Promise<void>;
}

const relojDelSistema: Reloj = { ahora: () => new Date() };

/** Cuenta que firma las transacciones del oráculo, y la comprobación de su firmante para `/salud` (ADR 0021). */
interface Firmante {
  readonly cuenta: Account;
  readonly salud?: () => Promise<void>;
}

async function crearFirmante(firma: ConfiguracionFirma, chainId: number): Promise<Firmante> {
  if (firma.tipo === "local") return { cuenta: privateKeyToAccount(firma.clavePrivada) };
  const cliente = new ClienteVault({ url: firma.url, autenticacion: firma.autenticacion });
  const cuenta = await crearCuentaVault({ cliente, montaje: firma.montaje, clave: firma.clave, chainId });
  return { cuenta, salud: () => cliente.salud() };
}

/**
 * Raíz de composición: el único lugar que conoce todos los adaptadores. Es asíncrona porque, con Vault, la
 * dirección del oráculo se lee de Vault antes de crear los clientes.
 */
export async function crearOraculo(config: Configuracion, reloj: Reloj = relojDelSistema): Promise<Oraculo> {
  const registro: Logger = pino({ name: "oraculo", level: config.nivelRegistro });
  const cadena = defineChain({
    id: config.chainId,
    name: `gobernanza-${config.chainId}`,
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [config.rpcUrl] } },
  });
  const transporte = http(config.rpcUrl);
  const firmante = await crearFirmante(config.firma, config.chainId);
  const cuenta = firmante.cuenta;
  if (config.direccionOraculo && !isAddressEqual(config.direccionOraculo, cuenta.address)) {
    throw new Error(
      `La cuenta del oráculo es ${cuenta.address} y no ORACULO_DIRECCION=${config.direccionOraculo}`,
    );
  }
  const publico = createPublicClient({
    chain: cadena,
    transport: transporte,
    pollingInterval: 500,
  }) as PublicClient;
  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 5 });
  // BullMQ en ESM necesita la instancia de ioredis; él duplica las conexiones bloqueantes que use.
  const conexion = new Redis(config.redisUrl, { maxRetriesPerRequest: null });
  const publicador = new PublicadorBullmq(conexion, reloj);
  const cuentaOraculo = new CuentaOraculo({
    publico,
    billetera: createWalletClient({ chain: cadena, transport: transporte, account: cuenta }),
    cuenta,
    cadena,
    esperaConfirmacionMs: config.esperaConfirmacionMs,
  });

  const dependencias: DependenciasOraculo = {
    verificador: new VerificadorEip712(config.chainId),
    politica: new PoliticaOraculo({
      firmantesAutorizados: config.firmantesIdp,
      administradoresAutorizados: config.administradores,
      antiguedadMaximaSegundos: config.antiguedadMaximaSegundos,
      toleranciaFuturoSegundos: config.toleranciaFuturoSegundos,
      plazoRevisionSegundos: config.plazoRevisionSegundos,
      vigenciaDias: config.vigenciaDias,
      pagosHabilitados: config.pagosHabilitados,
    }),
    ledger: new LedgerEas(cuentaOraculo, { eas: config.eas, esquema: config.esquemaDocumento }),
    repositorio: new RepositorioAtestacionesPg(pool),
    publicador,
    reloj,
  };
  const casos: CasosOraculo = {
    atestar: new AtestarDocumento(dependencias),
    revocar: new RevocarAtestacion(dependencias),
    operar: new OperarArriendo({
      ...dependencias,
      ledger: new LedgerLeaseManager(cuentaOraculo, config.leaseManager),
      repositorio: new RepositorioOperacionesPg(pool),
      publicador,
    }),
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
      servidor = servidorDeSalud(publico, pool, cuenta.address, config.chainId, firmante).listen(
        config.puerto,
      );
      void trabajador.run();
      registro.info(
        {
          cuenta: cuenta.address,
          chainId: config.chainId,
          firmante: config.firma.tipo,
          pagosHabilitados: config.pagosHabilitados,
        },
        "oráculo iniciado",
      );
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

/** `GET /salud`: 200 si responden el nodo, PostgreSQL y, si firma con él, Vault; 503 si no. */
function servidorDeSalud(
  publico: PublicClient,
  pool: pg.Pool,
  cuenta: string,
  chainId: number,
  firmante: Firmante,
): Server {
  return createServer(async (req, res) => {
    if (req.url !== "/salud") {
      res.writeHead(404).end();
      return;
    }
    try {
      const [bloque] = await Promise.all([
        publico.getBlockNumber(),
        pool.query("SELECT 1"),
        firmante.salud?.(),
      ]);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ estado: "ok", cuenta, chainId, bloque: Number(bloque) }));
    } catch (error) {
      res.writeHead(503, { "content-type": "application/json" });
      res.end(JSON.stringify({ estado: "degradado", error: (error as Error).message }));
    }
  });
}
