import type { EventoWebhook } from "./tipos.js";

/** Cabecera con la firma de cada entrega (ADR 0017). */
export const CABECERA_FIRMA = "X-Gobernanza-Signature";

/** La firma o la marca de tiempo de un webhook no son válidas: responder 400 y no procesar el evento. */
export class ErrorFirmaWebhook extends Error {
  override readonly name = "ErrorFirmaWebhook";
}

export interface OpcionesVerificacion {
  /** Cuerpo tal como llegó, sin volver a serializarlo: la firma cubre los bytes exactos. */
  readonly cuerpo: string | Uint8Array;
  /** Valor de `X-Gobernanza-Signature`: `t=<unix>,v1=<hex>`. */
  readonly firma: string | null | undefined;
  /** Secreto de la suscripción, entregado una sola vez al crearla. */
  readonly secreto: string;
  /** Diferencia máxima entre la marca de tiempo y el reloj local; protege de repeticiones. */
  readonly toleranciaSegundos?: number;
  /** Milisegundos desde la época Unix; para pruebas. */
  readonly ahora?: number;
}

const codificador = new TextEncoder();

/**
 * Verifica `X-Gobernanza-Signature: t=<unix>,v1=<HMAC-SHA256(secreto, "t.cuerpo")>` con Web Crypto, así
 * funciona en Node 22, en el runtime Edge de Next.js y en el navegador. Devuelve el evento ya interpretado;
 * su `id` es la clave de idempotencia, porque la API reintenta las entregas hasta 23 horas.
 */
export async function verificarWebhook(opciones: OpcionesVerificacion): Promise<EventoWebhook> {
  const { marca, firmas } = leerCabecera(opciones.firma);
  const tolerancia = opciones.toleranciaSegundos ?? 300;
  const ahora = Math.floor((opciones.ahora ?? Date.now()) / 1000);
  if (Math.abs(ahora - marca) > tolerancia) {
    throw new ErrorFirmaWebhook("La marca de tiempo del webhook está fuera de la tolerancia");
  }

  const cuerpo = typeof opciones.cuerpo === "string" ? codificador.encode(opciones.cuerpo) : opciones.cuerpo;
  const prefijo = codificador.encode(`${marca}.`);
  const mensaje = new Uint8Array(prefijo.length + cuerpo.length);
  mensaje.set(prefijo);
  mensaje.set(cuerpo, prefijo.length);
  const clave = await globalThis.crypto.subtle.importKey(
    "raw",
    codificador.encode(opciones.secreto),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  // `verify` compara en tiempo constante; se acepta cualquier v1 para admitir la rotación del secreto.
  for (const firma of firmas) {
    if (await globalThis.crypto.subtle.verify("HMAC", clave, firma, mensaje)) {
      return JSON.parse(new TextDecoder().decode(cuerpo)) as EventoWebhook;
    }
  }
  throw new ErrorFirmaWebhook("La firma del webhook no corresponde al cuerpo y al secreto");
}

function leerCabecera(cabecera: string | null | undefined): {
  marca: number;
  firmas: Uint8Array<ArrayBuffer>[];
} {
  let marca: number | undefined;
  const firmas: Uint8Array<ArrayBuffer>[] = [];
  for (const parte of (cabecera ?? "").split(",")) {
    const [clave, valor = ""] = parte.trim().split("=", 2);
    if (clave === "t" && /^\d{1,12}$/.test(valor)) marca = Number(valor);
    if (clave === "v1" && /^[0-9a-f]{64}$/i.test(valor)) firmas.push(deHex(valor));
  }
  if (marca === undefined || firmas.length === 0) {
    throw new ErrorFirmaWebhook(
      `Falta la cabecera ${CABECERA_FIRMA} o no tiene el formato t=<unix>,v1=<hex>`,
    );
  }
  return { marca, firmas };
}

function deHex(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}
