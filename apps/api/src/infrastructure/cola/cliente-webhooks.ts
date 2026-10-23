import { createHmac } from "node:crypto";
import type { EventoDominio } from "../../domain/modelos.js";
import type { ClienteWebhooks } from "../../domain/puertos.js";

/**
 * `X-Gobernanza-Signature: t=<unix>,v1=<HMAC-SHA256(secreto, "t.cuerpo")>` (ADR 0017). La plataforma
 * recalcula la firma con el cuerpo crudo, rechaza marcas de tiempo viejas y usa `id` como clave de
 * idempotencia.
 */
export function firmarWebhook(secreto: string, cuerpo: string, marca: number): string {
  const firma = createHmac("sha256", secreto).update(`${marca}.${cuerpo}`).digest("hex");
  return `t=${marca},v1=${firma}`;
}

export class ClienteWebhooksHttp implements ClienteWebhooks {
  constructor(
    private readonly esperaMs = 10_000,
    private readonly http: typeof fetch = fetch,
  ) {}

  async entregar(url: string, evento: EventoDominio, secreto: string): Promise<number> {
    const cuerpo = JSON.stringify(evento);
    const respuesta = await this.http(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "gobernanza-bemani-webhooks/1",
        "x-gobernanza-event": evento.type,
        "x-gobernanza-signature": firmarWebhook(secreto, cuerpo, Math.floor(Date.now() / 1000)),
      },
      body: cuerpo,
      redirect: "manual",
      signal: AbortSignal.timeout(this.esperaMs),
    });
    await respuesta.body?.cancel();
    return respuesta.status;
  }
}
