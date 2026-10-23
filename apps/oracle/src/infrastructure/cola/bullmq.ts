import { type ConnectionOptions, type Job, Queue, UnrecoverableError, Worker } from "bullmq";
import type { Logger } from "pino";
import type { AtestarDocumento } from "../../application/atestar-documento.js";
import type { OperarArriendo } from "../../application/operar-arriendo.js";
import type { RevocarAtestacion } from "../../application/revocar-atestacion.js";
import type { ResultadoOperacion } from "../../domain/arriendo.js";
import type { ResultadoAtestacion } from "../../domain/modelos.js";
import type { PublicadorOperaciones, PublicadorResultados, Reloj } from "../../domain/puertos.js";
import {
  aMensajeResultado,
  aMensajeResultadoOperacion,
  aSolicitud,
  aSolicitudOperacion,
  aSolicitudRevocacion,
  COLA_ATESTACIONES,
  COLA_RESULTADOS,
  MensajeInvalido,
  TRABAJO_ATESTAR,
  TRABAJO_OPERAR,
  TRABAJO_RESULTADO,
  TRABAJO_RESULTADO_OPERACION,
  TRABAJO_REVOCAR,
} from "./mensajes.js";

/**
 * Publica en la cola de la API. El jobId determinista evita duplicados mientras el trabajo exista; un
 * rechazo lleva el motivo, para que otro rechazo del mismo documento por otra causa también llegue.
 */
export class PublicadorBullmq implements PublicadorResultados, PublicadorOperaciones {
  private readonly cola: Queue;

  constructor(
    conexion: ConnectionOptions,
    private readonly reloj: Reloj,
  ) {
    this.cola = new Queue(COLA_RESULTADOS, {
      connection: conexion,
      defaultJobOptions: {
        attempts: 10,
        backoff: { type: "exponential", delay: 2_000 },
        removeOnComplete: 1_000,
        removeOnFail: 5_000,
      },
    });
  }

  async publicar(resultado: ResultadoAtestacion): Promise<void> {
    const mensaje = aMensajeResultado(resultado, this.reloj.ahora());
    const sufijo = "motivo" in resultado ? `.${resultado.motivo}` : "";
    await this.cola.add(TRABAJO_RESULTADO, mensaje, {
      jobId: `${resultado.documentoId}.${resultado.estado}${sufijo}`,
    });
  }

  async publicarOperacion(resultado: ResultadoOperacion): Promise<void> {
    const mensaje = aMensajeResultadoOperacion(resultado, this.reloj.ahora());
    const sufijo = resultado.estado === "RECHAZADA" ? `.${resultado.motivo}` : "";
    await this.cola.add(TRABAJO_RESULTADO_OPERACION, mensaje, {
      jobId: `${resultado.operacionId}.${resultado.estado}${sufijo}`,
    });
  }

  cerrar(): Promise<void> {
    return this.cola.close();
  }
}

export interface CasosOraculo {
  readonly atestar: AtestarDocumento;
  readonly revocar: RevocarAtestacion;
  readonly operar: OperarArriendo;
}

/**
 * Consume `oraculo.atestaciones` de a un trabajo: atestaciones, revocaciones y operaciones del arriendo salen
 * de una sola cuenta y en orden de nonce. Un mensaje que no cumple el contrato no se reintenta; un error
 * transitorio sí (incluida `OperacionEnCurso`), con el backoff que define quien encola (la API).
 */
export function crearTrabajador(conexion: ConnectionOptions, casos: CasosOraculo, registro: Logger): Worker {
  const trabajador = new Worker(
    COLA_ATESTACIONES,
    async (trabajo: Job) => {
      const resultado = await procesar(trabajo, casos);
      registro.info(resultado, "trabajo procesado");
      return resultado;
    },
    { connection: conexion, concurrency: 1, autorun: false },
  );
  trabajador.on("failed", (trabajo, error) =>
    registro.warn(
      { trabajo: trabajo?.id, intentos: trabajo?.attemptsMade, error: error.message },
      "trabajo fallido",
    ),
  );
  trabajador.on("error", (error) => registro.error({ error: error.message }, "error del trabajador"));
  return trabajador;
}

function procesar(
  trabajo: Job,
  { atestar, revocar, operar }: CasosOraculo,
): Promise<ResultadoAtestacion | ResultadoOperacion> {
  switch (trabajo.name) {
    case TRABAJO_ATESTAR:
      return atestar.ejecutar(validar(aSolicitud, trabajo.data));
    case TRABAJO_REVOCAR:
      return revocar.ejecutar(validar(aSolicitudRevocacion, trabajo.data));
    case TRABAJO_OPERAR:
      return operar.ejecutar(validar(aSolicitudOperacion, trabajo.data));
    default:
      throw new UnrecoverableError(`Trabajo desconocido: ${trabajo.name}`);
  }
}

/** Un mensaje que no cumple el contrato falla sin reintentos. */
function validar<T>(convertir: (datos: unknown) => T, datos: unknown): T {
  try {
    return convertir(datos);
  } catch (error) {
    if (error instanceof MensajeInvalido) throw new UnrecoverableError(error.message);
    throw error;
  }
}
