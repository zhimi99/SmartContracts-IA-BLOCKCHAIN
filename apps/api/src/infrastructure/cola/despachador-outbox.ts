import type { JobsOptions, Queue } from "bullmq";
import type { Logger } from "pino";
import type { PrismaClient } from "../persistencia/prisma/client.js";

interface FilaPendiente {
  id: string;
  destino: string;
  trabajo: string;
  datos: unknown;
}

/**
 * Publica en BullMQ las filas pendientes del outbox (ADR 0009 y 0017). Cada fila sale con su id como jobId:
 * si el proceso cae después de publicar y antes de marcarla, la segunda publicación no duplica el trabajo
 * mientras el primero exista. `FOR UPDATE SKIP LOCKED` permite varias réplicas de la API.
 */
export class DespachadorOutbox {
  private activo = false;
  private ciclo: Promise<void> | undefined;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly colas: ReadonlyMap<string, { cola: Queue; opciones: JobsOptions }>,
    private readonly registro: Logger,
    private readonly intervaloMs = 250,
    private readonly lote = 50,
  ) {}

  iniciar(): void {
    if (this.activo) return;
    this.activo = true;
    this.ciclo = this.recorrer();
  }

  async detener(): Promise<void> {
    this.activo = false;
    await this.ciclo;
  }

  /** Publica un lote; devuelve cuántas filas quedaron publicadas. */
  async despachar(): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const filas = await tx.$queryRaw<FilaPendiente[]>`
        SELECT id, destino, trabajo, datos FROM "gobernanza"."outbox_evento"
        WHERE publicado_en IS NULL ORDER BY creado_en LIMIT ${this.lote} FOR UPDATE SKIP LOCKED`;
      let publicadas = 0;
      for (const fila of filas) {
        const destino = this.colas.get(fila.destino);
        try {
          if (!destino) throw new Error(`Cola desconocida: ${fila.destino}`);
          await destino.cola.add(fila.trabajo, fila.datos, { ...destino.opciones, jobId: fila.id });
          await tx.outboxEvento.update({ where: { id: fila.id }, data: { publicadoEn: new Date() } });
          publicadas++;
        } catch (error) {
          const mensaje = (error as Error).message;
          this.registro.warn({ id: fila.id, destino: fila.destino, error: mensaje }, "outbox: no se publicó");
          await tx.outboxEvento.update({
            where: { id: fila.id },
            data: { intentos: { increment: 1 }, ultimoError: mensaje.slice(0, 500) },
          });
        }
      }
      return publicadas;
    });
  }

  private async recorrer(): Promise<void> {
    while (this.activo) {
      let publicadas = 0;
      try {
        publicadas = await this.despachar();
      } catch (error) {
        this.registro.error({ error: (error as Error).message }, "outbox: error al despachar");
      }
      if (publicadas < this.lote) await new Promise((r) => setTimeout(r, this.intervaloMs));
    }
  }
}
