import type { RolParte, TipoDocumento } from "./modelos.js";

/**
 * Política de gobernanza versionada (regla 4 de roles y permisos): cada expediente guarda la versión con la
 * que nació. La regla 1 exige atestar todos los documentos obligatorios antes de registrar el contrato.
 */
export interface Politica {
  readonly version: number;
  readonly documentosObligatorios: Readonly<Record<RolParte, readonly TipoDocumento[]>>;
  /** Tamaño máximo de un documento, en bytes (contrato: 15 MB). */
  readonly tamanoMaximo: number;
}

export const POLITICAS: Readonly<Record<number, Politica>> = {
  1: {
    version: 1,
    documentosObligatorios: {
      ARRENDADOR: ["CEDULA", "CERTIFICADO_PROPIEDAD"],
      ARRENDATARIO: ["CEDULA", "ROL_DE_PAGOS"],
      GARANTE: ["CEDULA", "ROL_DE_PAGOS"],
    },
    tamanoMaximo: 15 * 1024 * 1024,
  },
};

export const POLITICA_VIGENTE = 1;

export function politica(version: number): Politica {
  const encontrada = POLITICAS[version];
  if (!encontrada) throw new Error(`No existe la política v${version}`);
  return encontrada;
}
