import {
  type ConnectionOptions,
  type Job,
  type JobsOptions,
  Queue,
  UnrecoverableError,
  Worker,
} from "bullmq";
import type { Logger } from "pino";
import type { AplicarResultadoOperacion } from "../../application/aplicar-resultado-operacion.js";
import type { AplicarResultadoOraculo } from "../../application/aplicar-resultado-oraculo.js";
import type { ValidarDocumento } from "../../application/validar-documento.js";
import type { EntregarWebhook, RepartirEvento } from "../../application/webhooks.js";
import type { EventoDominio } from "../../domain/modelos.js";
import type { ColaEntregas } from "../../domain/puertos.js";
import {
  aEventoDominio,
  aResultadoOperacion,
  aResultadoOraculo,
  COLA_EVENTOS,
  COLA_ORACULO,
  COLA_RESULTADOS_ORACULO,
  COLA_VALIDACIONES,
  COLA_WEBHOOKS,
  MensajeInvalido,
  TRABAJO_ENTREGA,
  TRABAJO_EVENTO,
  TRABAJO_RESULTADO_ATESTACION,
  TRABAJO_RESULTADO_OPERACION,
  TRABAJO_VALIDAR,
} from "./mensajes.js";

const conservar = { removeOnComplete: { count: 1_000 }, removeOnFail: { count: 5_000 } } as const;

/**
 * Reintentos por cola (ADR 0017). Los del oráculo los fija quien encola, como espera el oráculo; las
 * entregas de webhooks reintentan hasta 12 veces desde 20 s, unas 23 horas en total.
 */
export const OPCIONES: Readonly<Record<string, JobsOptions>> = {
  [COLA_VALIDACIONES]: { attempts: 8, backoff: { type: "exponential", delay: 10_000 }, ...conservar },
  [COLA_ORACULO]: { attempts: 10, backoff: { type: "exponential", delay: 2_000 }, ...conservar },
  [COLA_EVENTOS]: { attempts: 5, backoff: { type: "exponential", delay: 2_000 }, ...conservar },
  [COLA_WEBHOOKS]: { attempts: 12, backoff: { type: "exponential", delay: 20_000 }, ...conservar },
};

/** Colas en las que publica el despachador del outbox. */
export function crearColas(conexion: ConnectionOptions): Map<string, { cola: Queue; opciones: JobsOptions }> {
  return new Map(
    [COLA_VALIDACIONES, COLA_ORACULO, COLA_EVENTOS].map((nombre) => [
      nombre,
      { cola: new Queue(nombre, { connection: conexion }), opciones: OPCIONES[nombre] ?? {} },
    ]),
  );
}

export class ColaEntregasBullmq implements ColaEntregas {
  private readonly cola: Queue;

  constructor(conexion: ConnectionOptions) {
    this.cola = new Queue(COLA_WEBHOOKS, { connection: conexion });
  }

  async encolar(evento: EventoDominio, suscripcionId: string): Promise<void> {
    await this.cola.add(
      TRABAJO_ENTREGA,
      { evento, suscripcionId },
      { ...OPCIONES[COLA_WEBHOOKS], jobId: `${evento.id}.${suscripcionId}` },
    );
  }

  cerrar(): Promise<void> {
    return this.cola.close();
  }
}

export interface CasosTrabajadores {
  readonly validar: ValidarDocumento;
  readonly aplicarResultado: AplicarResultadoOraculo;
  readonly aplicarResultadoOperacion: AplicarResultadoOperacion;
  readonly repartir: RepartirEvento;
  readonly entregar: EntregarWebhook;
}

/** Consumidores de la API. Un mensaje que no cumple el contrato no se reintenta. */
export function crearTrabajadores(
  conexion: ConnectionOptions,
  casos: CasosTrabajadores,
  registro: Logger,
): Worker[] {
  const trabajador = (cola: string, concurrencia: number, procesar: (trabajo: Job) => Promise<unknown>) => {
    const w = new Worker(
      cola,
      async (trabajo: Job) => {
        try {
          return await procesar(trabajo);
        } catch (error) {
          if (error instanceof MensajeInvalido) throw new UnrecoverableError(error.message);
          throw error;
        }
      },
      { connection: conexion, concurrency: concurrencia, autorun: false },
    );
    w.on("failed", (trabajo, error) =>
      registro.warn(
        { cola, trabajo: trabajo?.id, intentos: trabajo?.attemptsMade, error: error.message },
        "trabajo fallido",
      ),
    );
    w.on("error", (error) => registro.error({ cola, error: error.message }, "error del trabajador"));
    return w;
  };

  const validaciones = trabajador(COLA_VALIDACIONES, 4, (trabajo) => {
    exigirNombre(trabajo, TRABAJO_VALIDAR);
    return casos.validar.ejecutar(documentoIdDe(trabajo.data));
  });
  // Agotados los reintentos (el IDP no responde), la parte recibe un rechazo y puede volver a subirlo.
  validaciones.on("failed", (trabajo, error) => {
    const documentoId = (trabajo?.data as { documentoId?: unknown } | undefined)?.documentoId;
    if (!trabajo || typeof documentoId !== "string" || trabajo.attemptsMade < (trabajo.opts.attempts ?? 1))
      return;
    casos.validar
      .agotado(documentoId, error.message)
      .catch((e: Error) =>
        registro.error({ trabajo: trabajo.id, error: e.message }, "no se registró el rechazo"),
      );
  });

  return [
    validaciones,
    trabajador(COLA_RESULTADOS_ORACULO, 4, async (trabajo) => {
      if (trabajo.name === TRABAJO_RESULTADO_OPERACION) {
        return casos.aplicarResultadoOperacion.ejecutar(aResultadoOperacion(trabajo.data));
      }
      exigirNombre(trabajo, TRABAJO_RESULTADO_ATESTACION);
      return casos.aplicarResultado.ejecutar(aResultadoOraculo(trabajo.data));
    }),
    trabajador(COLA_EVENTOS, 4, (trabajo) => {
      exigirNombre(trabajo, TRABAJO_EVENTO);
      return casos.repartir.ejecutar(aEventoDominio(trabajo.data));
    }),
    trabajador(COLA_WEBHOOKS, 8, (trabajo) => {
      exigirNombre(trabajo, TRABAJO_ENTREGA);
      const { evento, suscripcionId } = trabajo.data as { evento: unknown; suscripcionId: string };
      return casos.entregar.ejecutar(aEventoDominio(evento), suscripcionId);
    }),
  ];
}

function exigirNombre(trabajo: Job, esperado: string): void {
  if (trabajo.name !== esperado) throw new MensajeInvalido(`Trabajo desconocido: ${trabajo.name}`);
}

function documentoIdDe(datos: unknown): string {
  const id = (datos as { documentoId?: unknown } | null)?.documentoId;
  if (typeof id !== "string") throw new MensajeInvalido("Falta documentoId");
  return id;
}
