import type { CodigoTipoDocumento, Direccion, Hex } from "./domain/modelos.js";

export interface Configuracion {
  readonly rpcUrl: string;
  readonly chainId: number;
  readonly eas: Direccion;
  readonly esquemaDocumento: Hex;
  /** Proxy UUPS del `LeaseManager` (ADR 0011 y 0016). */
  readonly leaseManager: Direccion;
  /** Solo para desarrollo y pruebas; en producción la clave vive en un KMS o HSM (ADR 0008). */
  readonly clavePrivada: Hex;
  readonly firmantesIdp: readonly Direccion[];
  /** Cuentas custodiadas de los administradores (ADR 0015); vacía, el oráculo no acepta sus decisiones. */
  readonly administradores: readonly Direccion[];
  readonly antiguedadMaximaSegundos: number;
  readonly toleranciaFuturoSegundos: number;
  readonly plazoRevisionSegundos: number;
  readonly esperaConfirmacionMs: number;
  readonly vigenciaDias: Partial<Record<CodigoTipoDocumento, number>>;
  readonly databaseUrl: string;
  readonly redisUrl: string;
  readonly puerto: number;
  readonly nivelRegistro: string;
}

const DIRECCION = /^0x[0-9a-fA-F]{40}$/;
const BYTES32 = /^0x[0-9a-fA-F]{64}$/;

export class ConfiguracionInvalida extends Error {
  override readonly name = "ConfiguracionInvalida";
}

/** Lee la configuración de variables `ORACULO_*`, `DATABASE_URL` y `REDIS_URL`; falla con todos los errores. */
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
    clavePrivada: patron<Hex>("ORACULO_CLAVE_PRIVADA", BYTES32),
    firmantesIdp: direcciones("ORACULO_FIRMANTES_IDP"),
    administradores: direcciones("ORACULO_ADMINISTRADORES", ""),
    antiguedadMaximaSegundos: entero("ORACULO_ANTIGUEDAD_MAXIMA_S", 86_400),
    toleranciaFuturoSegundos: entero("ORACULO_TOLERANCIA_FUTURO_S", 120),
    plazoRevisionSegundos: entero("ORACULO_PLAZO_REVISION_S", 30 * 86_400),
    esperaConfirmacionMs: entero("ORACULO_ESPERA_CONFIRMACION_MS", 30_000),
    vigenciaDias,
    databaseUrl: texto("DATABASE_URL"),
    redisUrl: texto("REDIS_URL", "redis://localhost:6379"),
    puerto: entero("ORACULO_PUERTO", 8081),
    nivelRegistro: texto("LOG_LEVEL", "info"),
  };
  if (errores.length) throw new ConfiguracionInvalida(errores.join("; "));
  return config;
}
