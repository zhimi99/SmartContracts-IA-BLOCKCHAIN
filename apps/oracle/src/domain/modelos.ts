/**
 * Modelo del oráculo (ADR 0008 y 0014). Sin dependencias de frameworks ni de viem (ADR 0003).
 */

export type Hex = `0x${string}`;
export type Direccion = Hex;

/** Códigos on-chain del `uint8 tipo` del esquema EAS; mismos que el motor IDP. Solo se agregan al final. */
export const TipoDocumento = {
  CEDULA: 1,
  CONTRATO_ARRIENDO: 2,
  ROL_DE_PAGOS: 3,
  CERTIFICADO_PROPIEDAD: 4,
  PLANILLA_SERVICIOS: 5,
} as const;
export type CodigoTipoDocumento = (typeof TipoDocumento)[keyof typeof TipoDocumento];

export const Decision = { APROBADO: 1, REVISION_HUMANA: 2, RECHAZADO: 3 } as const;
export type CodigoDecision = (typeof Decision)[keyof typeof Decision];

/** Mensaje EIP-712 `ResultadoValidacion` tal como lo firmó el motor IDP. */
export interface ResultadoValidacion {
  readonly docHash: Hex;
  readonly tipo: CodigoTipoDocumento;
  /** Puntos básicos (0-10000). */
  readonly score: number;
  /** Versión de modelo y política en UTF-8 como bytes32. */
  readonly modelVersion: Hex;
  readonly decision: CodigoDecision;
  /** Segundos Unix. */
  readonly emitidoEn: number;
}

export interface SolicitudAtestacion {
  readonly id: string;
  /** Clave de idempotencia. */
  readonly documentoId: string;
  readonly receptor: Direccion;
  readonly resultado: ResultadoValidacion;
  readonly firma: Hex;
}

export type MotivoRechazo =
  | "FIRMA_INVALIDA"
  | "FIRMANTE_NO_AUTORIZADO"
  | "DECISION_NO_APROBADA"
  | "RESULTADO_VENCIDO"
  | "RESULTADO_FUTURO"
  | "RECEPTOR_INVALIDO"
  | "CONFLICTO_DE_DOCUMENTO"
  | "TRANSACCION_REVERTIDA";

export interface Rechazo {
  readonly motivo: MotivoRechazo;
  readonly detalle: string;
}

export type EstadoAtestacion = "PENDIENTE" | "CONFIRMADA" | "RECHAZADA";

/** Transacción `attest` firmada antes de persistirse: reintentar la difunde de nuevo, nunca crea otra. */
export interface TransaccionPreparada {
  readonly txHash: Hex;
  readonly transaccionFirmada: Hex;
}

interface AtestacionBase {
  readonly documentoId: string;
  readonly docHash: Hex;
  readonly receptor: Direccion;
  readonly creadaEn: Date;
  readonly actualizadaEn: Date;
}

export interface AtestacionPendiente extends AtestacionBase, TransaccionPreparada {
  readonly estado: "PENDIENTE";
}

export interface AtestacionConfirmada extends AtestacionBase {
  readonly estado: "CONFIRMADA";
  readonly txHash: Hex;
  readonly easUid: Hex;
  readonly bloque: number;
}

export interface AtestacionRechazada extends AtestacionBase, Rechazo {
  readonly estado: "RECHAZADA";
  readonly txHash?: Hex;
}

export type Atestacion = AtestacionPendiente | AtestacionConfirmada | AtestacionRechazada;

/** Desenlace que el oráculo publica a la API (mensaje interno `oraculo.resultado-atestacion`). */
export type ResultadoAtestacion =
  | {
      readonly estado: "ATESTADO";
      readonly documentoId: string;
      readonly easUid: Hex;
      readonly txHash: Hex;
      readonly bloque: number;
      readonly receptor: Direccion;
    }
  | ({ readonly estado: "RECHAZADO"; readonly documentoId: string } & Rechazo);

export function desenlace(atestacion: AtestacionConfirmada | AtestacionRechazada): ResultadoAtestacion {
  if (atestacion.estado === "CONFIRMADA") {
    const { documentoId, easUid, txHash, bloque, receptor } = atestacion;
    return { estado: "ATESTADO", documentoId, easUid, txHash, bloque, receptor };
  }
  const { documentoId, motivo, detalle } = atestacion;
  return { estado: "RECHAZADO", documentoId, motivo, detalle };
}
