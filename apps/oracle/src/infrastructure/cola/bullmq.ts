import { type ConnectionOptions, type Job, Queue, UnrecoverableError, Worker } from "bullmq";
import type { Logger } from "pino";
import type { AtestarDocumento } from "../../application/atestar-documento.js";
import type { ResultadoAtestacion } from "../../domain/modelos.js";
import type { PublicadorResultados, Reloj } from "../../domain/puertos.js";
import {
  aMensajeResultado,
  aSolicitud,
  COLA_ATESTACIONES,
  COLA_RESULTADOS,
  MensajeInvalido,
  TRABAJO_RESULTADO,
} from "./mensajes.js";

/** Publica en la cola de la API. El jobId determinista evita duplicados mientras el trabajo exista. */
export class PublicadorBullmq implements PublicadorResultados {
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
    await this.cola.add(TRABAJO_RESULTADO, mensaje, {
      jobId: `${resultado.documentoId}.${resultado.estado}`,
    });
  }

  cerrar(): Promise<void> {
    return this.cola.close();
  }
}

/**
 * Consume `oraculo.atestaciones` de a un trabajo: las transacciones salen de una sola cuenta y en orden
 * de nonce. Un mensaje que no cumple el contrato no se reintenta; un error transitorio sí, con el
 * backoff que define quien encola (la API).
 */
export function crearTrabajador(
  conexion: ConnectionOptions,
  caso: AtestarDocumento,
  registro: Logger,
): Worker {
  const trabajador = new Worker(
    COLA_ATESTACIONES,
    async (trabajo: Job) => {
      let solicitud: ReturnType<typeof aSolicitud>;
      try {
        solicitud = aSolicitud(trabajo.data);
      } catch (error) {
        if (error instanceof MensajeInvalido) throw new UnrecoverableError(error.message);
        throw error;
      }
      const resultado = await caso.ejecutar(solicitud);
      registro.info(resultado, "atestación procesada");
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
