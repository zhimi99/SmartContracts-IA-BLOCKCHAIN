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

/**
 * Mensaje EIP-712 `DecisionRevision` firmado por un administrador para un resultado en revisión humana
 * (ADR 0015). Solo vale para el resultado cuyo digest EIP-712 es `resultadoDigest`.
 */
export interface DecisionAdministrador {
  readonly docHash: Hex;
  readonly resultadoDigest: Hex;
  readonly decision: typeof Decision.APROBADO | typeof Decision.RECHAZADO;
  /** keccak-256 del motivo; el texto queda en la bitácora de la API. */
  readonly motivoHash: Hex;
  /** Segundos Unix. */
  readonly decididoEn: number;
  readonly firma: Hex;
}

export interface SolicitudAtestacion {
  readonly id: string;
  /** Clave de idempotencia. */
  readonly documentoId: string;
  readonly receptor: Direccion;
  readonly resultado: ResultadoValidacion;
  readonly firma: Hex;
  /** Obligatoria si el resultado está en revisión humana. */
  readonly decisionAdministrador?: DecisionAdministrador;
}

/** Mensaje EIP-712 `RevocacionAtestacion` firmado por un administrador (ADR 0015). */
export interface SolicitudRevocacion {
  readonly id: string;
  readonly documentoId: string;
  readonly easUid: Hex;
  readonly docHash: Hex;
  readonly motivoHash: Hex;
  /** Segundos Unix. */
  readonly decididoEn: number;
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
  | "TRANSACCION_REVERTIDA"
  | "REVISION_SIN_DECISION"
  | "ADMINISTRADOR_NO_AUTORIZADO"
  | "DECISION_INVALIDA"
  | "DECISION_VENCIDA"
  | "ATESTACION_NO_ENCONTRADA";

export interface Rechazo<M extends string = MotivoRechazo> {
  readonly motivo: M;
  readonly detalle: string;
}

export type EstadoAtestacion = "PENDIENTE" | "CONFIRMADA" | "RECHAZADA" | "REVOCANDO" | "REVOCADA";

/** Transacción firmada antes de persistirse: reintentar la difunde de nuevo, nunca crea otra. */
export interface TransaccionPreparada {
  readonly txHash: Hex;
  readonly transaccionFirmada: Hex;
}

/** Administrador que aprobó un caso en revisión humana. */
export interface Revision {
  readonly revisor: Direccion;
  readonly motivoHash: Hex;
}

/** Administrador que firmó la revocación y transacción `revoke`. */
export interface Revocacion {
  readonly revocador: Direccion;
  readonly motivoHash: Hex;
  readonly txHash: Hex;
}

interface AtestacionBase {
  readonly documentoId: string;
  readonly docHash: Hex;
  readonly receptor: Direccion;
  /** Presente si el resultado pasó por revisión humana. */
  readonly revision?: Revision;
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

/** Atestación vigente on-chain con su transacción `revoke` ya firmada y persistida. */
export interface AtestacionRevocando extends Omit<AtestacionConfirmada, "estado"> {
  readonly estado: "REVOCANDO";
  readonly revocacion: Revocacion & { readonly transaccionFirmada: Hex };
}

export interface AtestacionRevocada extends Omit<AtestacionConfirmada, "estado"> {
  readonly estado: "REVOCADA";
  readonly revocacion: Revocacion & { readonly bloque: number };
}

export type Atestacion =
  | AtestacionPendiente
  | AtestacionConfirmada
  | AtestacionRechazada
  | AtestacionRevocando
  | AtestacionRevocada;

/** Desenlace que el oráculo publica a la API (mensaje interno `oraculo.resultado-atestacion`). */
export type ResultadoAtestacion =
  | {
      readonly estado: "ATESTADO";
      readonly documentoId: string;
      readonly easUid: Hex;
      readonly txHash: Hex;
      readonly bloque: number;
      readonly receptor: Direccion;
      readonly revisor?: Direccion;
    }
  | ({ readonly estado: "RECHAZADO" | "REVOCACION_RECHAZADA"; readonly documentoId: string } & Rechazo)
  | {
      readonly estado: "REVOCADO";
      readonly documentoId: string;
      readonly easUid: Hex;
      /** Transacción `revoke`. */
      readonly txHash: Hex;
      readonly bloque: number;
      readonly revocador: Direccion;
    };

/** Lo que la API debe saber de una atestación; mientras se revoca, sigue vigente on-chain. */
export function desenlace(atestacion: Exclude<Atestacion, AtestacionPendiente>): ResultadoAtestacion {
  const { documentoId } = atestacion;
  switch (atestacion.estado) {
    case "RECHAZADA":
      return { estado: "RECHAZADO", documentoId, motivo: atestacion.motivo, detalle: atestacion.detalle };
    case "REVOCADA": {
      const { easUid, revocacion } = atestacion;
      return {
        estado: "REVOCADO",
        documentoId,
        easUid,
        txHash: revocacion.txHash,
        bloque: revocacion.bloque,
        revocador: revocacion.revocador,
      };
    }
    default: {
      const { easUid, txHash, bloque, receptor, revision } = atestacion;
      return {
        estado: "ATESTADO",
        documentoId,
        easUid,
        txHash,
        bloque,
        receptor,
        ...(revision ? { revisor: revision.revisor } : {}),
      };
    }
  }
}
