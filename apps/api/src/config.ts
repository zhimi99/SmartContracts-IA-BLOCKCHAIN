import type { Hex } from "./domain/modelos.js";
import type { CuentaServicioConfigurada } from "./infrastructure/auth/tokens.js";

export interface Configuracion {
  readonly puerto: number;
  readonly databaseUrl: string;
  readonly redisUrl: string;
  readonly chainId: number;
  readonly supabase: {
    /** JWKS de Supabase Auth; si falta, se usa el secreto HS256 de un proyecto con claves heredadas. */
    readonly jwksUrl?: string;
    readonly jwtSecreto?: string;
    readonly emisor: string;
    readonly audiencia: string;
  };
  readonly tokensServicio: {
    readonly emisor: string;
    readonly secreto: string;
    readonly cuentas: readonly CuentaServicioConfigurada[];
  };
  /** Clave maestra AES-256 que envuelve las claves de cada expediente (ADR 0018). */
  readonly claveMaestra: Uint8Array;
  /** Semilla de las cuentas custodiadas (ADR 0018). */
  readonly semillaCustodia: Uint8Array;
  readonly almacen:
    | { readonly tipo: "disco"; readonly directorio: string }
    | {
        readonly tipo: "supabase";
        readonly url: string;
        readonly claveServicio: string;
        readonly bucket: string;
      };
  readonly idp: { readonly url: string; readonly token: string };
  /** Proxy del `LeaseManager` (ADR 0016): sin él, las partes no pueden firmar el contrato. */
  readonly leaseManager?: Hex;
  /** Explorador de bloques para los enlaces del contrato (Blockscout de `infra/besu`). */
  readonly exploradorUrl?: string;
  /** Cada cuánto se buscan contratos en mora, en milisegundos; 0 la desactiva (ADR 0019). */
  readonly vigilanciaMoraMs: number;
  /** Módulo de pagos, mora y multas (ADR 0030); apagado por defecto. */
  readonly pagosHabilitados: boolean;
  readonly exigirMfaAdmin: boolean;
  readonly webhooksHttp: boolean;
  readonly nivelRegistro: string;
}

export class ConfiguracionInvalida extends Error {
  override readonly name = "ConfiguracionInvalida";
}

const HEX32 = /^(0x)?[0-9a-fA-F]{64}$/;
const DIRECCION = /^0x[0-9a-fA-F]{40}$/;
const SCOPES = new Set(["expedientes:write", "webhooks:write"]);

/** Lee la configuración del entorno (ver `.env.example`); falla con todos los errores juntos. */
export function leerConfiguracion(env: NodeJS.ProcessEnv = process.env): Configuracion {
  const errores: string[] = [];
  const texto = (nombre: string, defecto?: string): string => {
    const valor = env[nombre]?.trim() || defecto;
    if (valor === undefined) errores.push(`Falta ${nombre}`);
    return valor ?? "";
  };
  const opcional = (nombre: string): string | undefined => env[nombre]?.trim() || undefined;
  const entero = (nombre: string, defecto?: number): number => {
    const valor = Number(texto(nombre, defecto?.toString()));
    if (!Number.isInteger(valor) || valor <= 0) errores.push(`${nombre} debe ser un entero positivo`);
    return valor;
  };
  const booleano = (nombre: string): boolean =>
    ["1", "true", "si", "sí"].includes((env[nombre] ?? "").toLowerCase());
  const clave = (nombre: string): Uint8Array => {
    const valor = texto(nombre);
    if (valor && !HEX32.test(valor))
      errores.push(`${nombre} debe tener 32 bytes en hex (openssl rand -hex 32)`);
    return Buffer.from(valor.replace(/^0x/, ""), "hex");
  };

  const jwksUrl = opcional("SUPABASE_JWKS_URL");
  const jwtSecreto = opcional("SUPABASE_JWT_SECRET");
  if (!jwksUrl && !jwtSecreto) errores.push("Falta SUPABASE_JWKS_URL (o SUPABASE_JWT_SECRET)");
  const secretoTokens = texto("API_SECRETO_TOKENS");
  if (secretoTokens && secretoTokens.length < 32)
    errores.push("API_SECRETO_TOKENS debe tener al menos 32 caracteres");

  const tipoAlmacen = texto("API_ALMACEN", "disco");
  let almacen: Configuracion["almacen"] = {
    tipo: "disco",
    directorio: texto("API_ALMACEN_DIRECTORIO", ".almacen"),
  };
  if (tipoAlmacen === "supabase") {
    almacen = {
      tipo: "supabase",
      url: texto("SUPABASE_URL"),
      claveServicio: texto("SUPABASE_SERVICE_ROLE_KEY"),
      bucket: texto("STORAGE_BUCKET", "gobernanza-documentos"),
    };
  } else if (tipoAlmacen !== "disco") {
    errores.push("API_ALMACEN debe ser disco o supabase");
  }

  const leaseManager = opcional("API_LEASE_MANAGER");
  if (leaseManager && !DIRECCION.test(leaseManager)) {
    errores.push("API_LEASE_MANAGER debe ser una dirección 0x de 20 bytes");
  }
  const exploradorUrl = opcional("API_EXPLORADOR_URL");
  if (exploradorUrl && !URL.canParse(exploradorUrl)) errores.push("API_EXPLORADOR_URL debe ser una URL");
  const vigilanciaMora = Number(texto("API_VIGILANCIA_MORA_S", "3600"));
  if (!Number.isInteger(vigilanciaMora) || vigilanciaMora < 0) {
    errores.push("API_VIGILANCIA_MORA_S debe ser un entero mayor o igual que 0");
  }

  const configuracion: Configuracion = {
    puerto: entero("API_PUERTO", 3000),
    databaseUrl: texto("DATABASE_URL"),
    redisUrl: texto("REDIS_URL", "redis://localhost:6379"),
    chainId: entero("CHAIN_ID"),
    supabase: {
      ...(jwksUrl ? { jwksUrl } : {}),
      ...(jwtSecreto ? { jwtSecreto } : {}),
      emisor: texto("SUPABASE_JWT_ISSUER"),
      audiencia: texto("SUPABASE_JWT_AUDIENCE", "authenticated"),
    },
    tokensServicio: {
      emisor: texto("API_EMISOR_TOKENS", "gobernanza-api"),
      secreto: secretoTokens,
      cuentas: cuentasServicio(env.API_CUENTAS_SERVICIO, errores),
    },
    claveMaestra: clave("API_CLAVE_MAESTRA"),
    semillaCustodia: clave("API_SEMILLA_CUSTODIA"),
    almacen,
    idp: { url: texto("IDP_URL"), token: texto("IDP_TOKEN_SERVICIO") },
    ...(leaseManager ? { leaseManager: leaseManager as Hex } : {}),
    ...(exploradorUrl ? { exploradorUrl } : {}),
    vigilanciaMoraMs: vigilanciaMora * 1000,
    pagosHabilitados: booleano("API_PAGOS_HABILITADOS"),
    exigirMfaAdmin: booleano("API_EXIGIR_MFA_ADMIN"),
    webhooksHttp: booleano("API_WEBHOOKS_HTTP"),
    nivelRegistro: texto("API_NIVEL_REGISTRO", "info"),
  };
  if (errores.length > 0)
    throw new ConfiguracionInvalida(`Configuración inválida:\n- ${errores.join("\n- ")}`);
  return configuracion;
}

/** `API_CUENTAS_SERVICIO`: `[{"clienteId": "...", "secretoSha256": "<hex>", "scopes": ["..."]}]`. */
function cuentasServicio(valor: string | undefined, errores: string[]): CuentaServicioConfigurada[] {
  if (!valor?.trim()) return [];
  try {
    const cuentas = JSON.parse(valor) as CuentaServicioConfigurada[];
    const validas =
      Array.isArray(cuentas) &&
      cuentas.every(
        (c) =>
          typeof c.clienteId === "string" &&
          /^[0-9a-f]{64}$/.test(c.secretoSha256) &&
          Array.isArray(c.scopes) &&
          c.scopes.every((s) => SCOPES.has(s)),
      );
    if (validas) return cuentas;
  } catch {
    // Se informa abajo.
  }
  errores.push("API_CUENTAS_SERVICIO debe ser una lista JSON de {clienteId, secretoSha256, scopes}");
  return [];
}
