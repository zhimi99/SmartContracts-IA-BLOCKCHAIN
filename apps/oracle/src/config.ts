import { readFileSync } from "node:fs";
import type { CodigoTipoDocumento, Direccion, Hex } from "./domain/modelos.js";

/** Autenticación del oráculo en Vault: AppRole en despliegue; token solo en desarrollo y pruebas. */
export type AutenticacionVault =
  | { readonly token: string }
  | { readonly roleId: string; readonly secretId: string };

/** Cómo firma el oráculo sus transacciones (ADR 0021). */
export type ConfiguracionFirma =
  | {
      /** Clave en una variable de entorno: solo desarrollo y pruebas. */
      readonly tipo: "local";
      readonly clavePrivada: Hex;
    }
  | {
      /** Clave dentro de Vault, con el plugin `firmante-eth`; nunca llega al oráculo. */
      readonly tipo: "vault";
      readonly url: string;
      readonly montaje: string;
      readonly clave: string;
      readonly autenticacion: AutenticacionVault;
    };

export interface Configuracion {
  readonly rpcUrl: string;
  readonly chainId: number;
  readonly eas: Direccion;
  readonly esquemaDocumento: Hex;
  /** Proxy UUPS del `LeaseManager` (ADR 0011 y 0016). */
  readonly leaseManager: Direccion;
  readonly firma: ConfiguracionFirma;
  /** Dirección esperada de la cuenta del oráculo; si se indica, el oráculo no arranca con otra. */
  readonly direccionOraculo?: Direccion;
  readonly firmantesIdp: readonly Direccion[];
  /** Cuentas custodiadas de los administradores (ADR 0015); vacía, el oráculo no acepta sus decisiones. */
  readonly administradores: readonly Direccion[];
  readonly antiguedadMaximaSegundos: number;
  readonly toleranciaFuturoSegundos: number;
  readonly plazoRevisionSegundos: number;
  readonly esperaConfirmacionMs: number;
  readonly vigenciaDias: Partial<Record<CodigoTipoDocumento, number>>;
  /** Módulo de pagos (ADR 0030); apagado por defecto. */
  readonly pagosHabilitados: boolean;
  readonly databaseUrl: string;
  readonly redisUrl: string;
  readonly puerto: number;
  readonly nivelRegistro: string;
}

const DIRECCION = /^0x[0-9a-fA-F]{40}$/;
const BYTES32 = /^0x[0-9a-fA-F]{64}$/;
/** Nombre de clave que acepta el plugin (`framework.GenericNameRegex`). */
const NOMBRE_VAULT = /^\w([\w.-]*\w)?$/;

export class ConfiguracionInvalida extends Error {
  override readonly name = "ConfiguracionInvalida";
}

/**
 * Lee la configuración de variables `ORACULO_*`, `DATABASE_URL` y `REDIS_URL`; falla con todos los errores. Lee
 * además el archivo de `ORACULO_VAULT_SECRET_ID_ARCHIVO`, si se indica.
 */
export function leerConfiguracion(env: NodeJS.ProcessEnv = process.env): Configuracion {
  const errores: string[] = [];
  const texto = (nombre: string, defecto?: string): string => {
    const valor = env[nombre]?.trim() || defecto;
    if (valor === undefined) errores.push(`Falta ${nombre}`);
    return valor ?? "";
  };
  const patron = <T extends string>(nombre: string, re: RegExp): T => {
    const valor = texto(nombre);
    if (valor && !re.test(valor)) errores.push(`${nombre} tiene un formato inválido`);
    return valor as T;
  };
  const entero = (nombre: string, defecto?: number): number => {
    const valor = Number(texto(nombre, defecto?.toString()));
    if (!Number.isInteger(valor) || valor < 0) errores.push(`${nombre} debe ser un entero no negativo`);
    return valor;
  };

  const direcciones = (nombre: string, defecto?: string): Direccion[] => {
    const lista = texto(nombre, defecto)
      .split(",")
      .map((d) => d.trim())
      .filter(Boolean) as Direccion[];
    if (lista.some((d) => !DIRECCION.test(d))) errores.push(`${nombre} contiene direcciones inválidas`);
    return lista;
  };

  let vigenciaDias: Partial<Record<CodigoTipoDocumento, number>> = {};
  try {
    vigenciaDias = JSON.parse(texto("ORACULO_VIGENCIA_DIAS", "{}"));
  } catch {
    errores.push('ORACULO_VIGENCIA_DIAS debe ser JSON, por ejemplo {"3": 90}');
  }

  const config: Configuracion = {
    rpcUrl: texto("ORACULO_RPC_URL"),
    chainId: entero("ORACULO_CHAIN_ID"),
    eas: patron<Direccion>("ORACULO_EAS", DIRECCION),
    esquemaDocumento: patron<Hex>("ORACULO_ESQUEMA_DOCUMENTO", BYTES32),
    leaseManager: patron<Direccion>("ORACULO_LEASE_MANAGER", DIRECCION),
    firma: leerFirma(env, texto, patron, errores),
    ...(env.ORACULO_DIRECCION?.trim()
      ? { direccionOraculo: patron<Direccion>("ORACULO_DIRECCION", DIRECCION) }
      : {}),
    firmantesIdp: direcciones("ORACULO_FIRMANTES_IDP"),
    administradores: direcciones("ORACULO_ADMINISTRADORES", ""),
    antiguedadMaximaSegundos: entero("ORACULO_ANTIGUEDAD_MAXIMA_S", 86_400),
    toleranciaFuturoSegundos: entero("ORACULO_TOLERANCIA_FUTURO_S", 120),
    plazoRevisionSegundos: entero("ORACULO_PLAZO_REVISION_S", 30 * 86_400),
    esperaConfirmacionMs: entero("ORACULO_ESPERA_CONFIRMACION_MS", 30_000),
    vigenciaDias,
    pagosHabilitados: ["1", "true", "si", "sí"].includes(
      (env.ORACULO_PAGOS_HABILITADOS ?? "").trim().toLowerCase(),
    ),
    databaseUrl: texto("DATABASE_URL"),
    redisUrl: texto("REDIS_URL", "redis://localhost:6379"),
    puerto: entero("ORACULO_PUERTO", 8081),
    nivelRegistro: texto("LOG_LEVEL", "info"),
  };
  if (errores.length) throw new ConfiguracionInvalida(errores.join("; "));
  return config;
}

/** `ORACULO_FIRMANTE`: `local` (por defecto) o `vault`. Con Vault, la clave privada no puede estar en el entorno. */
function leerFirma(
  env: NodeJS.ProcessEnv,
  texto: (nombre: string, defecto?: string) => string,
  patron: <T extends string>(nombre: string, re: RegExp) => T,
  errores: string[],
): ConfiguracionFirma {
  const tipo = texto("ORACULO_FIRMANTE", "local");
  if (tipo === "local") return { tipo, clavePrivada: patron<Hex>("ORACULO_CLAVE_PRIVADA", BYTES32) };
  if (tipo !== "vault") {
    errores.push("ORACULO_FIRMANTE debe ser local o vault");
    return { tipo: "local", clavePrivada: "0x" };
  }

  if (env.ORACULO_CLAVE_PRIVADA?.trim()) {
    errores.push("ORACULO_CLAVE_PRIVADA no se usa con ORACULO_FIRMANTE=vault: quítela del entorno");
  }
  const url = texto("ORACULO_VAULT_ADDR").replace(/\/+$/, "");
  if (url && !/^https?:\/\/[^/]+/.test(url)) errores.push("ORACULO_VAULT_ADDR debe ser una URL http(s)");
  const montaje = texto("ORACULO_VAULT_MONTAJE", "oraculo-eth").replace(/^\/+|\/+$/g, "");
  const clave = texto("ORACULO_VAULT_CLAVE", "oraculo");
  if (!NOMBRE_VAULT.test(clave)) errores.push("ORACULO_VAULT_CLAVE tiene un formato inválido");

  const token = env.ORACULO_VAULT_TOKEN?.trim();
  const roleId = env.ORACULO_VAULT_ROLE_ID?.trim();
  let secretId = env.ORACULO_VAULT_SECRET_ID?.trim();
  const archivo = env.ORACULO_VAULT_SECRET_ID_ARCHIVO?.trim();
  if (archivo) {
    try {
      secretId = readFileSync(archivo, "utf8").trim();
    } catch {
      errores.push(`No se pudo leer ORACULO_VAULT_SECRET_ID_ARCHIVO (${archivo})`);
    }
  }
  if (token && (roleId || secretId)) {
    errores.push("Indique ORACULO_VAULT_TOKEN o AppRole (ORACULO_VAULT_ROLE_ID y su secret_id), no ambos");
  }
  if (token) return { tipo, url, montaje, clave, autenticacion: { token } };
  if (!roleId || !secretId) {
    errores.push(
      "Con ORACULO_FIRMANTE=vault falta ORACULO_VAULT_ROLE_ID con ORACULO_VAULT_SECRET_ID(_ARCHIVO)",
    );
  }
  return { tipo, url, montaje, clave, autenticacion: { roleId: roleId ?? "", secretId: secretId ?? "" } };
}
