import type { RolParte, TipoDocumento } from "./modelos.js";

/**
 * Política de gobernanza versionada (regla 4 de roles y permisos): cada expediente guarda la versión con la
 * que nació, y cada contrato la vigente al generarse. La regla 1 exige atestar todos los documentos
 * obligatorios antes de registrar el contrato.
 */
export interface Politica {
  readonly version: number;
  readonly documentosObligatorios: Readonly<Record<RolParte, readonly TipoDocumento[]>>;
  /** Tamaño máximo de un documento, en bytes (contrato: 15 MB). */
  readonly tamanoMaximo: number;
  /** Días de gracia después de cada vencimiento antes de la multa y la mora (ADR 0016). */
  readonly diasGracia: number;
  /** Multa por pago tardío, en puntos básicos del canon; el `LeaseManager` la limita al 20 %. */
  readonly multaBps: number;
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
    diasGracia: 5,
    multaBps: 500,
  },
};

export const POLITICA_VIGENTE = 1;

export function politica(version: number): Politica {
  const encontrada = POLITICAS[version];
  if (!encontrada) throw new Error(`No existe la política v${version}`);
  return encontrada;
}
