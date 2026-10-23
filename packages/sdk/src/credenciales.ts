import { ErrorOauth } from "./errores.js";

export interface OpcionesCredenciales {
  /** URL base de la API; el token se pide a `POST /v1/oauth/token`. */
  readonly baseUrl: string;
  readonly clienteId: string;
  readonly secreto: string;
  /** Subconjunto de scopes; por omisión, todos los de la cuenta. */
  readonly scopes?: readonly string[];
  /** Segundos antes del vencimiento en que se renueva el token. */
  readonly margenSegundos?: number;
  readonly fetch?: typeof globalThis.fetch;
  /** Milisegundos desde la época Unix; para pruebas. */
  readonly ahora?: () => number;
}

interface TokenVigente {
  readonly valor: string;
  readonly venceEn: number;
}

/**
 * Token de una cuenta de servicio con *client credentials* (RFC 6749, sección 4.4), pensado para el backend
 * Next.js: guarda el token hasta poco antes de vencer y comparte la petición en curso entre llamadas
 * simultáneas. No usar en el navegador, porque expondría el secreto de la cuenta.
 */
export function credencialesDeCliente(opciones: OpcionesCredenciales): () => Promise<string> {
  const margen = (opciones.margenSegundos ?? 60) * 1000;
  const ahora = opciones.ahora ?? Date.now;
  const fetch = opciones.fetch ?? globalThis.fetch;
  const url = `${opciones.baseUrl.replace(/\/+$/, "")}/v1/oauth/token`;
  // RFC 6749, sección 2.3.1: el identificador y el secreto se codifican como formulario antes de Base64.
  const basico = btoa(`${formulario(opciones.clienteId)}:${formulario(opciones.secreto)}`);
  let vigente: TokenVigente | undefined;
  let enCurso: Promise<TokenVigente> | undefined;

  async function emitir(): Promise<TokenVigente> {
    const cuerpo = new URLSearchParams({ grant_type: "client_credentials" });
    if (opciones.scopes?.length) cuerpo.set("scope", opciones.scopes.join(" "));
    const respuesta = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Basic ${basico}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: cuerpo,
    });
    const datos = (await respuesta.json().catch(() => ({}))) as Record<string, unknown>;
    if (!respuesta.ok || typeof datos.access_token !== "string" || typeof datos.expires_in !== "number") {
      throw new ErrorOauth(respuesta.status, datos);
    }
    return { valor: datos.access_token, venceEn: ahora() + datos.expires_in * 1000 };
  }

  return async () => {
    if (vigente && ahora() < vigente.venceEn - margen) return vigente.valor;
    enCurso ??= emitir().finally(() => {
      enCurso = undefined;
    });
    vigente = await enCurso;
    return vigente.valor;
  };
}

function formulario(texto: string): string {
  return encodeURIComponent(texto).replace(/%20/g, "+");
}
