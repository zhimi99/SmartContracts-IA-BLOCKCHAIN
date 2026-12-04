import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { Worker } from "bullmq";
import { Redis } from "ioredis";
import { createRemoteJWKSet } from "jose";
import { type Logger, pino } from "pino";
import { AplicarResultadoOperacion } from "./application/aplicar-resultado-operacion.js";
import { AplicarResultadoOraculo } from "./application/aplicar-resultado-oraculo.js";
import { ObtenerArchivoDocumento } from "./application/archivo-documento.js";
import { ListarAuditoria } from "./application/auditoria.js";
import {
  CambiarEstadoInmueble,
  ListarInmuebles,
  ObtenerInmueble,
  PublicarInmueble,
} from "./application/catalogo.js";
import {
  ActivarContrato,
  DecidirSolicitud,
  FirmarContrato,
  GenerarContrato,
  ListarPagos,
  ObtenerContrato,
  RegistrarPago,
  RegistrarPagoMulta,
  TerminarContrato,
} from "./application/contratos.js";
import type { Dependencias } from "./application/dependencias.js";
import {
  AgregarParte,
  CrearExpediente,
  ListarExpedientes,
  ObtenerExpediente,
} from "./application/expedientes.js";
import {
  DecidirPostulacion,
  ListarPostulaciones,
  ObtenerPostulacion,
  Postular,
  RetirarPostulacion,
} from "./application/postulaciones.js";
import { DecidirRevision, ObtenerValidacion } from "./application/revision.js";
import { RevocarAtestacion } from "./application/revocar-atestacion.js";
import { SubirDocumento } from "./application/subir-documento.js";
import { ValidarDocumento } from "./application/validar-documento.js";
import { VerificarDocumento } from "./application/verificar-documento.js";
import { VigilarMora } from "./application/vigilar-mora.js";
import { EntregarWebhook, RepartirEvento, SuscribirWebhook } from "./application/webhooks.js";
import type { Configuracion } from "./config.js";
import { POLITICA_VIGENTE, politica } from "./domain/politica.js";
import type { Almacen, ClienteWebhooks, MotorIdp } from "./domain/puertos.js";
import { AlmacenDisco } from "./infrastructure/almacen/almacen-disco.js";
import { AlmacenSupabase } from "./infrastructure/almacen/almacen-supabase.js";
import { ServicioTokens } from "./infrastructure/auth/tokens.js";
import { CifradorAesGcm, ProveedorClavesLocal } from "./infrastructure/cifrado/aes-gcm.js";
import { ColaEntregasBullmq, crearColas, crearTrabajadores } from "./infrastructure/cola/bullmq.js";
import { ClienteWebhooksHttp } from "./infrastructure/cola/cliente-webhooks.js";
import { DespachadorOutbox } from "./infrastructure/cola/despachador-outbox.js";
import { CustodiaHkdf } from "./infrastructure/custodia/custodia-hkdf.js";
import { crearAplicacionHttp } from "./infrastructure/http/aplicacion.js";
import { ClienteIdp } from "./infrastructure/idp/cliente-idp.js";
import { crearPrisma } from "./infrastructure/persistencia/cliente.js";
import { RepositorioIdempotencia } from "./infrastructure/persistencia/idempotencia.js";
import type { PrismaClient } from "./infrastructure/persistencia/prisma/client.js";
import { UnidadDeTrabajoPrisma } from "./infrastructure/persistencia/repositorios.js";
import { GeneradorAleatorio, HuellasSha256, RelojSistema } from "./infrastructure/sistema.js";
import { TareaPeriodica } from "./infrastructure/tareas/tarea-periodica.js";

export interface Api {
  readonly http: NestFastifyApplication;
  readonly despachador: DespachadorOutbox;
  /** Vigilancia de mora (ADR 0019); `ejecutar()` hace una pasada a demanda. */
  readonly vigilanteMora: TareaPeriodica;
  readonly prisma: PrismaClient;
  readonly registro: Logger;
  /** Arranca el despachador del outbox, los consumidores de las colas y la vigilancia de mora. */
  iniciar(): Promise<void>;
  detener(): Promise<void>;
}

/** Adaptadores que las pruebas pueden reemplazar. */
export interface Reemplazos {
  readonly idp?: MotorIdp;
  readonly webhooks?: ClienteWebhooks;
  readonly almacen?: Almacen;
  readonly registro?: Logger;
}

/** Raíz de composición: arma los adaptadores, los casos de uso y la aplicación HTTP (ADR 0003 y 0017). */
export async function crearApi(config: Configuracion, reemplazos: Reemplazos = {}): Promise<Api> {
  const registro = reemplazos.registro ?? pino({ name: "gobernanza-api", level: config.nivelRegistro });
  const prisma = crearPrisma(config.databaseUrl);
  const conexion = new Redis(config.redisUrl, { maxRetriesPerRequest: null });
  const custodia = new CustodiaHkdf(config.semillaCustodia, config.chainId);
  const entregas = new ColaEntregasBullmq(conexion);
  const reloj = new RelojSistema();

  const d: Dependencias = {
    uow: new UnidadDeTrabajoPrisma(prisma),
    almacen: reemplazos.almacen ?? almacen(config),
    claves: new ProveedorClavesLocal(config.claveMaestra),
    cifrador: new CifradorAesGcm(),
    huellas: new HuellasSha256(),
    idp: reemplazos.idp ?? new ClienteIdp(config.idp.url, config.idp.token),
    custodia,
    firmas: custodia,
    webhooks: reemplazos.webhooks ?? new ClienteWebhooksHttp(),
    entregas,
    reloj,
    ids: new GeneradorAleatorio(),
    opciones: {
      exigirMfaAdmin: config.exigirMfaAdmin,
      webhooksHttp: config.webhooksHttp,
      ...(config.leaseManager ? { leaseManager: config.leaseManager } : {}),
      ...(config.exploradorUrl ? { exploradorUrl: config.exploradorUrl } : {}),
      pagosHabilitados: config.pagosHabilitados,
    },
  };
  if (!config.leaseManager) {
    registro.warn("Sin API_LEASE_MANAGER: las partes no podrán firmar contratos hasta configurarlo");
  }
  registro.info(
    { pagosHabilitados: config.pagosHabilitados },
    config.pagosHabilitados
      ? "Módulo de pagos encendido: pagos, mora y multas (API_PAGOS_HABILITADOS)"
      : "Módulo de pagos apagado: la cadena registra solo los contratos aprobados (ADR 0030)",
  );

  const tokens = new ServicioTokens({
    claveSupabase: config.supabase.jwksUrl
      ? createRemoteJWKSet(new URL(config.supabase.jwksUrl))
      : new TextEncoder().encode(config.supabase.jwtSecreto),
    emisorSupabase: config.supabase.emisor,
    audienciaSupabase: config.supabase.audiencia,
    secretoServicio: new TextEncoder().encode(config.tokensServicio.secreto),
    emisorServicio: config.tokensServicio.emisor,
    cuentas: config.tokensServicio.cuentas,
  });

  const http = await crearAplicacionHttp({
    casos: {
      crearExpediente: new CrearExpediente(d),
      obtenerExpediente: new ObtenerExpediente(d),
      listarExpedientes: new ListarExpedientes(d),
      agregarParte: new AgregarParte(d),
      subirDocumento: new SubirDocumento(d),
      obtenerValidacion: new ObtenerValidacion(d),
      obtenerArchivo: new ObtenerArchivoDocumento(d),
      decidirRevision: new DecidirRevision(d),
      revocarAtestacion: new RevocarAtestacion(d),
      verificarDocumento: new VerificarDocumento(d),
      listarAuditoria: new ListarAuditoria(d),
      suscribirWebhook: new SuscribirWebhook(d),
      generarContrato: new GenerarContrato(d),
      obtenerContrato: new ObtenerContrato(d),
      listarPagos: new ListarPagos(d),
      firmarContrato: new FirmarContrato(d),
      activarContrato: new ActivarContrato(d),
      registrarPago: new RegistrarPago(d),
      registrarPagoMulta: new RegistrarPagoMulta(d),
      terminarContrato: new TerminarContrato(d),
      decidirSolicitud: new DecidirSolicitud(d),
      publicarInmueble: new PublicarInmueble(d),
      listarInmuebles: new ListarInmuebles(d),
      obtenerInmueble: new ObtenerInmueble(d),
      cambiarEstadoInmueble: new CambiarEstadoInmueble(d),
      postular: new Postular(d),
      listarPostulaciones: new ListarPostulaciones(d),
      obtenerPostulacion: new ObtenerPostulacion(d),
      decidirPostulacion: new DecidirPostulacion(d),
      retirarPostulacion: new RetirarPostulacion(d),
    },
    tokens,
    idempotencia: new RepositorioIdempotencia(prisma),
    reloj,
    registro,
    tamanoMaximoArchivo: politica(POLITICA_VIGENTE).tamanoMaximo,
  });

  const colas = crearColas(conexion);
  const despachador = new DespachadorOutbox(prisma, colas, registro);
  const vigilarMora = new VigilarMora(d);
  const vigilanteMora = new TareaPeriodica(
    "vigilancia-mora",
    // La mora es parte del módulo de pagos (ADR 0030).
    config.pagosHabilitados ? config.vigilanciaMoraMs : 0,
    () => vigilarMora.ejecutar(),
    registro,
  );
  let trabajadores: Worker[] = [];

  return {
    http,
    despachador,
    vigilanteMora,
    prisma,
    registro,
    async iniciar() {
      trabajadores = crearTrabajadores(
        conexion,
        {
          validar: new ValidarDocumento(d),
          aplicarResultado: new AplicarResultadoOraculo(d),
          aplicarResultadoOperacion: new AplicarResultadoOperacion(d),
          repartir: new RepartirEvento(d),
          entregar: new EntregarWebhook(d),
        },
        registro,
      );
      for (const trabajador of trabajadores) void trabajador.run();
      despachador.iniciar();
      vigilanteMora.iniciar();
    },
    async detener() {
      await vigilanteMora.detener();
      await despachador.detener();
      await Promise.all(trabajadores.map((t) => t.close()));
      await Promise.all([...colas.values()].map(({ cola }) => cola.close()));
      await entregas.cerrar();
      await http.close();
      await prisma.$disconnect();
      conexion.disconnect();
    },
  };
}

function almacen(config: Configuracion): Almacen {
  const a = config.almacen;
  return a.tipo === "supabase"
    ? new AlmacenSupabase(a.url, a.claveServicio, a.bucket)
    : new AlmacenDisco(a.directorio);
}
