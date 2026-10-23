import { Prohibido, SolicitudInvalida } from "../domain/errores.js";
import type { EventoDominio, SuscripcionWebhook, TipoEvento } from "../domain/modelos.js";
import { actor, type Principal, tieneScope } from "../domain/principal.js";
import type { Dependencias } from "./dependencias.js";

/** Contexto con que se protege el secreto de una suscripción (ADR 0018). */
export const contextoWebhook = (suscripcionId: string) => `webhook:${suscripcionId}`;

const codificador = new TextEncoder();
const decodificador = new TextDecoder();

/** La entrega no recibió 2xx: la cola la reintenta con espera exponencial durante unas 23 horas. */
export class EntregaFallida extends Error {
  override readonly name = "EntregaFallida";
}

export class SuscribirWebhook {
  constructor(private readonly d: Dependencias) {}

  /** Devuelve el secreto HMAC una sola vez; después solo existe protegido con la clave maestra. */
  async ejecutar(
    principal: Principal,
    datos: { url: string; eventos: TipoEvento[] },
  ): Promise<{ id: string; secret: string }> {
    if (!tieneScope(principal, "webhooks:write")) {
      throw new Prohibido("Solo una cuenta de servicio con webhooks:write puede suscribirse");
    }
    const url = new URL(datos.url);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && this.d.opciones.webhooksHttp)) {
      throw new SolicitudInvalida("La URL del webhook debe usar https");
    }
    if (datos.eventos.length === 0) throw new SolicitudInvalida("Indique al menos un evento");

    const { ids, reloj, claves, uow } = this.d;
    const id = ids.uuid();
    const secreto = ids.secreto();
    const ahora = reloj.ahora();
    const suscripcion: SuscripcionWebhook = {
      id,
      clienteId: principal.id,
      url: url.toString(),
      eventos: [...new Set(datos.eventos)],
      secretoCifrado: await claves.proteger(codificador.encode(secreto), contextoWebhook(id)),
      activa: true,
      creadaEn: ahora,
    };
    await uow.ejecutar(async (r) => {
      await r.suscripciones.crear(suscripcion);
      await r.bitacora.registrar(
        {
          actor: actor(principal),
          accion: "webhook.suscrito",
          entidad: `webhook:${id}`,
          detalle: { url: suscripcion.url, eventos: suscripcion.eventos },
        },
        ahora,
      );
    });
    return { id, secret: secreto };
  }
}

/** Trabajo `evento-dominio`: una entrega por suscripción activa al tipo del evento. */
export class RepartirEvento {
  constructor(private readonly d: Dependencias) {}

  async ejecutar(evento: EventoDominio): Promise<number> {
    const suscripciones = await this.d.uow.ejecutar((r) => r.suscripciones.activasPara(evento.type));
    for (const { id } of suscripciones) await this.d.entregas.encolar(evento, id);
    return suscripciones.length;
  }
}

/** Trabajo `entregar-webhook`: firma el evento con el secreto de la suscripción y lo entrega. */
export class EntregarWebhook {
  constructor(private readonly d: Dependencias) {}

  async ejecutar(evento: EventoDominio, suscripcionId: string): Promise<number | "OMITIDO"> {
    const suscripcion = await this.d.uow.ejecutar((r) => r.suscripciones.buscar(suscripcionId));
    if (!suscripcion?.activa) return "OMITIDO";
    const secreto = decodificador.decode(
      await this.d.claves.revelar(suscripcion.secretoCifrado, contextoWebhook(suscripcion.id)),
    );
    const estado = await this.d.webhooks.entregar(suscripcion.url, evento, secreto);
    if (estado < 200 || estado >= 300) {
      throw new EntregaFallida(`La plataforma respondió ${estado} al evento ${evento.id}`);
    }
    return estado;
  }
}
