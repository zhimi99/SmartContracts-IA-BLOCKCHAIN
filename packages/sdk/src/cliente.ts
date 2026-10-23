import createClient, { type Client, type Middleware } from "openapi-fetch";
import { ErrorApi } from "./errores.js";
import type { paths } from "./generado/api.js";

export type ClienteGobernanza = Client<paths>;

/** Devuelve el token Bearer vigente; se llama antes de cada petición. */
export type ProveedorToken = () => string | Promise<string>;

export interface OpcionesCliente {
  /** URL base de la API, por ejemplo `https://gobernanza.example.com`. */
  readonly baseUrl: string;
  /**
   * JWT de Supabase del usuario (frontend) o el proveedor de `credencialesDeCliente` (backend). Sin token,
   * solo responden las operaciones públicas: `/v1/verificar/{hash}` y `/salud`.
   */
  readonly token?: string | ProveedorToken;
  /** `fetch` propio, por ejemplo para pruebas o para añadir trazas. */
  readonly fetch?: (peticion: Request) => Promise<Response>;
  /** Cabeceras que viajan en todas las peticiones. */
  readonly cabeceras?: Record<string, string>;
}

/**
 * Cliente tipado de la API v1, generado desde `openapi.yaml`. Cada método devuelve `{ data, error, response }`;
 * `exigir` convierte la respuesta en el dato o en un `ErrorApi`.
 *
 * @example
 * const api = crearCliente({ baseUrl, token: () => sesion.access_token });
 * const contrato = await exigir(api.GET("/v1/contratos/{contratoId}", { params: { path: { contratoId } } }));
 */
export function crearCliente(opciones: OpcionesCliente): ClienteGobernanza {
  const cliente = createClient<paths>({
    baseUrl: opciones.baseUrl.replace(/\/+$/, ""),
    ...(opciones.fetch ? { fetch: opciones.fetch } : {}),
    ...(opciones.cabeceras ? { headers: opciones.cabeceras } : {}),
  });
  const { token } = opciones;
  if (token !== undefined) cliente.use(autenticacion(typeof token === "string" ? () => token : token));
  return cliente;
}

function autenticacion(token: ProveedorToken): Middleware {
  return {
    async onRequest({ request, schemaPath }) {
      // El endpoint de tokens se autentica con las credenciales del cliente, no con un Bearer.
      if (schemaPath === "/v1/oauth/token" || request.headers.has("Authorization")) return request;
      request.headers.set("Authorization", `Bearer ${await token()}`);
      return request;
    },
  };
}

/** Lo que devuelve cada método del cliente: `{ data, response }` si salió bien, `{ error, response }` si no. */
interface Respuesta {
  readonly data?: unknown;
  readonly error?: unknown;
  readonly response: Response;
}

/** El tipo del dato de la respuesta exitosa, sin depender de `exactOptionalPropertyTypes` del consumidor. */
export type DatoDe<R> = R extends { data: infer D } ? D : never;

/** El dato de una respuesta exitosa; en otro caso lanza `ErrorApi` con el problema RFC 9457. */
export async function exigir<R extends Respuesta>(peticion: Promise<R> | R): Promise<DatoDe<R>> {
  const { data, error, response } = await peticion;
  if (error !== undefined || !response.ok) throw ErrorApi.desde(response, error);
  return data as DatoDe<R>;
}

/**
 * Clave para la cabecera `Idempotency-Key`, obligatoria en todo POST salvo `/v1/oauth/token`. Debe crearse una
 * vez por operación de negocio y reutilizarse en cada reintento: así la API devuelve la respuesta guardada.
 */
export function nuevaClaveIdempotencia(): string {
  return globalThis.crypto.randomUUID();
}
