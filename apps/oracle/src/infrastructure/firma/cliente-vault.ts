import type { AutenticacionVault } from "../../config.js";

/** Error de Vault con su código HTTP y los mensajes que devolvió. */
export class ErrorVault extends Error {
  override readonly name = "ErrorVault";
  constructor(
    readonly codigo: number,
    readonly ruta: string,
    mensajes: readonly string[],
  ) {
    super(`Vault respondió ${codigo} en ${ruta}${mensajes.length ? `: ${mensajes.join("; ")}` : ""}`);
  }
}

export interface OpcionesClienteVault {
  readonly url: string;
  readonly autenticacion: AutenticacionVault;
  readonly tiempoMaximoMs?: number;
  /** Inyectable en pruebas. */
  readonly fetch?: typeof fetch;
  readonly ahora?: () => number;
}

interface Sesion {
  readonly token: string;
  /** Instante (ms) desde el que conviene renovar la sesión; infinito con un token fijo. */
  readonly renovarDesde: number;
}

/** Fracción de la vida del token tras la cual se vuelve a iniciar sesión con AppRole. */
const FRACCION_RENOVACION = 0.8;

/**
 * Cliente HTTP mínimo de la API de Vault (`/v1`). Con AppRole inicia sesión al primer uso, vuelve a hacerlo antes
 * de que venza el token y una vez más si Vault responde 403 (token revocado). Nunca registra el token ni el
 * secret_id.
 */
export class ClienteVault {
  private sesion: Sesion | undefined;
  private iniciando: Promise<Sesion> | undefined;
  private readonly fetch: typeof fetch;
  private readonly ahora: () => number;

  constructor(private readonly o: OpcionesClienteVault) {
    this.fetch = o.fetch ?? globalThis.fetch;
    this.ahora = o.ahora ?? Date.now;
  }

  leer<T>(ruta: string): Promise<T> {
    return this.autenticada<T>("GET", ruta);
  }

  escribir<T>(ruta: string, datos: Record<string, unknown>): Promise<T> {
    return this.autenticada<T>("POST", ruta, datos);
  }

  /** `sys/health` sin token: falla si Vault está sellado, sin inicializar o no responde. */
  async salud(): Promise<void> {
    const respuesta = await this.pedir("GET", "sys/health");
    if (respuesta.status !== 200) throw new ErrorVault(respuesta.status, "sys/health", ["no está activo"]);
  }

  private async autenticada<T>(metodo: string, ruta: string, datos?: Record<string, unknown>): Promise<T> {
    let sesion = await this.sesionVigente();
    let respuesta = await this.pedir(metodo, ruta, datos, sesion.token);
    if (respuesta.status === 403 && "roleId" in this.o.autenticacion) {
      this.sesion = undefined;
      sesion = await this.sesionVigente();
      respuesta = await this.pedir(metodo, ruta, datos, sesion.token);
    }
    // Una escritura sin datos que devolver (por ejemplo, config) responde 204 sin cuerpo.
    if (respuesta.status === 204) return undefined as T;
    return (await this.cuerpo<{ data: T }>(respuesta, ruta)).data;
  }

  private async sesionVigente(): Promise<Sesion> {
    if (this.sesion && this.ahora() < this.sesion.renovarDesde) return this.sesion;
    // Las peticiones concurrentes comparten un único inicio de sesión.
    this.iniciando ??= this.iniciarSesion().finally(() => {
      this.iniciando = undefined;
    });
    this.sesion = await this.iniciando;
    return this.sesion;
  }

  private iniciarSesion(): Promise<Sesion> {
    const autenticacion = this.o.autenticacion;
    if ("token" in autenticacion) {
      return Promise.resolve({ token: autenticacion.token, renovarDesde: Number.POSITIVE_INFINITY });
    }
    return this.iniciarAppRole(autenticacion.roleId, autenticacion.secretId);
  }

  private async iniciarAppRole(roleId: string, secretId: string): Promise<Sesion> {
    const inicio = this.ahora();
    const respuesta = await this.pedir("POST", "auth/approle/login", {
      role_id: roleId,
      secret_id: secretId,
    });
    const { auth } = await this.cuerpo<{ auth: { client_token: string; lease_duration: number } }>(
      respuesta,
      "auth/approle/login",
    );
    const vida = auth.lease_duration > 0 ? auth.lease_duration * 1000 : Number.POSITIVE_INFINITY;
    return { token: auth.client_token, renovarDesde: inicio + vida * FRACCION_RENOVACION };
  }

  private pedir(
    metodo: string,
    ruta: string,
    datos?: Record<string, unknown>,
    token?: string,
  ): Promise<Response> {
    const cabeceras: Record<string, string> = { accept: "application/json" };
    if (token) cabeceras["x-vault-token"] = token;
    if (datos) cabeceras["content-type"] = "application/json";
    return this.fetch(`${this.o.url}/v1/${ruta}`, {
      method: metodo,
      headers: cabeceras,
      ...(datos ? { body: JSON.stringify(datos) } : {}),
      signal: AbortSignal.timeout(this.o.tiempoMaximoMs ?? 10_000),
    });
  }

  private async cuerpo<T>(respuesta: Response, ruta: string): Promise<T> {
    const texto = await respuesta.text();
    let json: unknown;
    try {
      json = texto ? JSON.parse(texto) : undefined;
    } catch {
      json = undefined;
    }
    if (!respuesta.ok || json === undefined) {
      const errores = (json as { errors?: unknown } | undefined)?.errors;
      throw new ErrorVault(respuesta.status, ruta, Array.isArray(errores) ? errores.map(String) : []);
    }
    return json as T;
  }
}
