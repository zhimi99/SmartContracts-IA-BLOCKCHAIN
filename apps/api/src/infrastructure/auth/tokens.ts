import { createHash, timingSafeEqual } from "node:crypto";
import { decodeJwt, type JWTPayload, type JWTVerifyGetKey, jwtVerify, SignJWT } from "jose";
import { NoAutenticado } from "../../domain/errores.js";
import { type Principal, ROLES_GOBERNANZA, type RolGobernanza } from "../../domain/principal.js";

export interface CuentaServicioConfigurada {
  readonly clienteId: string;
  /** SHA-256 en hex del secreto: el secreto en claro nunca se configura. */
  readonly secretoSha256: string;
  readonly scopes: readonly string[];
}

export interface OpcionesTokens {
  /** JWKS de Supabase Auth (claves asimétricas) o el secreto HS256 de un proyecto con claves heredadas. */
  readonly claveSupabase: JWTVerifyGetKey | Uint8Array;
  readonly emisorSupabase: string;
  readonly audienciaSupabase: string;
  /** Secreto HS256 de los tokens propios de cuentas de servicio (al menos 32 bytes). */
  readonly secretoServicio: Uint8Array;
  readonly emisorServicio: string;
  readonly cuentas: readonly CuentaServicioConfigurada[];
  readonly vigenciaSegundos?: number;
}

/** Error de `POST /v1/oauth/token` con el código de RFC 6749, sección 5.2. */
export class ErrorOauth extends Error {
  override readonly name = "ErrorOauth";

  constructor(
    readonly codigo: "invalid_request" | "invalid_client" | "unsupported_grant_type" | "invalid_scope",
    mensaje: string,
  ) {
    super(mensaje);
  }
}

export interface TokenEmitido {
  readonly access_token: string;
  readonly token_type: "Bearer";
  readonly expires_in: number;
  readonly scope: string;
}

/**
 * Verifica los JWT de Supabase (usuarios, ADR 0004) y emite y verifica los de cuentas de servicio
 * (client credentials, ADR 0017). El emisor del token decide cuál de los dos caminos se usa.
 */
export class ServicioTokens {
  private readonly vigencia: number;

  constructor(private readonly o: OpcionesTokens) {
    if (o.secretoServicio.byteLength < 32) throw new Error("El secreto de tokens de servicio es muy corto");
    this.vigencia = o.vigenciaSegundos ?? 900;
  }

  async verificar(token: string): Promise<Principal> {
    let emisor: string | undefined;
    try {
      emisor = decodeJwt(token).iss;
    } catch {
      throw new NoAutenticado("Token mal formado");
    }
    try {
      return emisor === this.o.emisorServicio
        ? await this.verificarServicio(token)
        : await this.verificarUsuario(token);
    } catch (error) {
      if (error instanceof NoAutenticado) throw error;
      throw new NoAutenticado(`Token inválido: ${(error as Error).message}`);
    }
  }

  async emitir(clienteId: string, secreto: string, scopeSolicitado?: string): Promise<TokenEmitido> {
    const cuenta = this.o.cuentas.find((c) => c.clienteId === clienteId);
    const huella = createHash("sha256").update(secreto).digest();
    const esperada = Buffer.from(cuenta?.secretoSha256 ?? "00".repeat(32), "hex");
    if (!cuenta || esperada.length !== huella.length || !timingSafeEqual(esperada, huella)) {
      throw new ErrorOauth("invalid_client", "Credenciales de cliente inválidas");
    }
    const pedidos = scopeSolicitado?.split(" ").filter(Boolean) ?? [...cuenta.scopes];
    if (pedidos.some((s) => !cuenta.scopes.includes(s))) {
      throw new ErrorOauth("invalid_scope", "El cliente no tiene alguno de los scopes pedidos");
    }
    const scope = pedidos.join(" ");
    const accessToken = await new SignJWT({ scope })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuer(this.o.emisorServicio)
      .setAudience(this.o.emisorServicio)
      .setSubject(clienteId)
      .setIssuedAt()
      .setExpirationTime(`${this.vigencia}s`)
      .sign(this.o.secretoServicio);
    return { access_token: accessToken, token_type: "Bearer", expires_in: this.vigencia, scope };
  }

  private async verificarServicio(token: string): Promise<Principal> {
    const { payload } = await jwtVerify(token, this.o.secretoServicio, {
      issuer: this.o.emisorServicio,
      audience: this.o.emisorServicio,
      algorithms: ["HS256"],
    });
    if (!payload.sub || !this.o.cuentas.some((c) => c.clienteId === payload.sub)) {
      throw new NoAutenticado("Cuenta de servicio desconocida");
    }
    const scope = typeof payload.scope === "string" ? payload.scope : "";
    return { tipo: "servicio", id: payload.sub, scopes: scope.split(" ").filter(Boolean) };
  }

  private async verificarUsuario(token: string): Promise<Principal> {
    const opciones = { issuer: this.o.emisorSupabase, audience: this.o.audienciaSupabase };
    const { claveSupabase: clave } = this.o;
    const { payload } =
      clave instanceof Uint8Array
        ? await jwtVerify(token, clave, { ...opciones, algorithms: ["HS256"] })
        : await jwtVerify(token, clave, opciones);
    if (!payload.sub) throw new NoAutenticado("El token no identifica al usuario");
    return { tipo: "usuario", id: payload.sub, rol: rolDe(payload), mfa: payload.aal === "aal2" };
  }
}

/** `gobernanza_role` en la raíz (hook de Supabase) o en `app_metadata`; un valor desconocido es sin rol. */
function rolDe(payload: JWTPayload): RolGobernanza | null {
  const metadata = payload.app_metadata as Record<string, unknown> | undefined;
  const valor = payload.gobernanza_role ?? metadata?.gobernanza_role;
  if (typeof valor !== "string") return null;
  const rol = valor.toUpperCase() as RolGobernanza;
  return ROLES_GOBERNANZA.includes(rol) ? rol : null;
}
