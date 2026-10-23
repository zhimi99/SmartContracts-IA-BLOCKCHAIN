import type { Logger } from "pino";

/**
 * Ejecuta una tarea cada `intervaloMs` sin solaparse consigo misma; un error se registra y la tarea sigue en
 * el próximo ciclo. Con un intervalo de 0 queda desactivada, pero `ejecutar` sigue disponible.
 */
export class TareaPeriodica {
  private temporizador: NodeJS.Timeout | undefined;
  private enCurso: Promise<void> | undefined;

  constructor(
    private readonly nombre: string,
    private readonly intervaloMs: number,
    private readonly tarea: () => Promise<unknown>,
    private readonly registro: Logger,
  ) {}

  iniciar(): void {
    if (this.temporizador || this.intervaloMs <= 0) return;
    this.temporizador = setInterval(() => void this.ejecutar(), this.intervaloMs);
    this.temporizador.unref();
  }

  /** Una pasada; si ya hay una en curso, espera a esa en lugar de empezar otra. */
  ejecutar(): Promise<void> {
    this.enCurso ??= this.tarea()
      .then((resultado) => this.registro.debug({ tarea: this.nombre, resultado }, "tarea periódica"))
      .catch((error: Error) =>
        this.registro.error({ tarea: this.nombre, error: error.message }, "tarea fallida"),
      )
      .finally(() => {
        this.enCurso = undefined;
      });
    return this.enCurso;
  }

  async detener(): Promise<void> {
    clearInterval(this.temporizador);
    this.temporizador = undefined;
    await this.enCurso;
  }
}
