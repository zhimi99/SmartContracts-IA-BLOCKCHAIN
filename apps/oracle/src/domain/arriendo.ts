/**
 * Operaciones del arriendo que el oráculo ejecuta en el `LeaseManager` (ADR 0011 y 0016). Sin dependencias de
 * frameworks ni de viem (ADR 0003).
 */
import type { Direccion, Hex, Rechazo, TransaccionPreparada } from "./modelos.js";

/** Códigos on-chain del `uint8 operacion` de `DecisionArriendo`. Solo se agregan al final. */
export const CodigoOperacion = {
  CREAR: 1,
  FIRMAR: 2,
  ACTIVAR: 3,
  REGISTRAR_PAGO: 4,
  MARCAR_MORA: 5,
  LIQUIDAR_DEUDA: 6,
  TERMINAR: 7,
} as const;
export type TipoOperacion = keyof typeof CodigoOperacion;

/** `TerminationReason` del `LeaseManager`, en el mismo orden. */
export const MotivoTerminacion = { FIN_DE_PLAZO: 0, MUTUO_ACUERDO: 1, INCUMPLIMIENTO: 2 } as const;

/** Monto en unidades del token de garantía (centavos) como texto decimal: un uint128 no cabe en un `number`. */
export type Unidades = string;

/** Struct `Terms` del `LeaseManager`: direcciones seudónimas, montos y fechas, nunca datos personales (ADR 0005). */
export interface TerminosArriendo {
  readonly arrendador: Direccion;
  readonly arrendatario: Direccion;
  readonly canon: Unidades;
  readonly deposito: Unidades;
  /** Segundos Unix. */
  readonly inicio: number;
  readonly fin: number;
  readonly periodos: number;
  readonly diasGracia: number;
  readonly multaBps: number;
  readonly versionPolitica: number;
}

export type Instruccion =
  | {
      readonly operacion: "CREAR";
      readonly terminos: TerminosArriendo;
      readonly atestaciones: readonly Hex[];
      /** Vencimiento de cada período en segundos Unix; fija el `dueAt` de pagos y mora. */
      readonly calendario: readonly number[];
    }
  | { readonly operacion: "FIRMAR"; readonly firma: Hex }
  | { readonly operacion: "ACTIVAR" }
  | { readonly operacion: "REGISTRAR_PAGO"; readonly periodo: number; readonly pagadoEn: number }
  | { readonly operacion: "MARCAR_MORA"; readonly periodo: number }
  | { readonly operacion: "LIQUIDAR_DEUDA"; readonly monto: Unidades }
  | { readonly operacion: "TERMINAR"; readonly motivo: keyof typeof MotivoTerminacion };

const AUTORIZADAS = ["ACTIVAR", "REGISTRAR_PAGO", "LIQUIDAR_DEUDA", "TERMINAR"] as const;

/** Operaciones del módulo de pagos (ADR 0030); las demás forman el registro del contrato. */
const DE_PAGO = ["REGISTRAR_PAGO", "MARCAR_MORA", "LIQUIDAR_DEUDA"] as const;

export function esOperacionDePago(instruccion: Instruccion): boolean {
  return (DE_PAGO as readonly string[]).includes(instruccion.operacion);
}

/** Instrucciones con efecto económico, que exigen la decisión firmada de un administrador. */
export type InstruccionAutorizada = Extract<Instruccion, { operacion: (typeof AUTORIZADAS)[number] }>;

export function requiereDecision(instruccion: Instruccion): instruccion is InstruccionAutorizada {
  return (AUTORIZADAS as readonly string[]).includes(instruccion.operacion);
}

/**
 * Campos de `DecisionArriendo(string operacionId, uint256 leaseId, uint8 operacion, bytes32 parametrosHash,
 * bytes32 motivoHash, uint64 decididoEn)` que no están en la solicitud, con la firma del administrador.
 */
export interface DecisionArriendo {
  readonly leaseId: string;
  /** keccak-256 de `abi.encode` de los parámetros on-chain de la instrucción. */
  readonly parametrosHash: Hex;
  /** keccak-256 del motivo o de la referencia del pago; el texto queda en la bitácora de la API. */
  readonly motivoHash: Hex;
  /** Segundos Unix. */
  readonly decididoEn: number;
  readonly firma: Hex;
}

export interface SolicitudOperacion {
  readonly id: string;
  /** Clave de idempotencia: una por operación de negocio de la API. */
  readonly operacionId: string;
  readonly contratoId: string;
  readonly instruccion: Instruccion;
  readonly decisionAdministrador?: DecisionArriendo;
}

/** Arriendo que una operación CREAR confirmada registró on-chain. */
export interface Arriendo {
  readonly contratoId: string;
  readonly leaseId: string;
  readonly calendario: readonly number[];
}

export type EstadoArriendo = "VALIDADO" | "FIRMADO" | "ACTIVO" | "EN_MORA" | "TERMINADO";

/** Estado del arriendo leído del `LeaseManager`. */
export interface ArriendoOnChain {
  readonly estado: EstadoArriendo;
  readonly periodosPagados: number;
  readonly deuda: Unidades;
}

/** Lo que informan los eventos del `LeaseManager` en la transacción de la operación. */
export interface EfectoOperacion {
  readonly firmante?: Direccion;
  readonly periodo?: number;
  readonly multa?: Unidades;
  readonly aArrendador?: Unidades;
  readonly aArrendatario?: Unidades;
}

export type MotivoRechazoOperacion =
  | "CONFLICTO_DE_OPERACION"
  | "ARRIENDO_NO_ENCONTRADO"
  | "ARRIENDO_YA_REGISTRADO"
  | "CALENDARIO_INVALIDO"
  | "PERIODO_NO_PENDIENTE"
  | "FECHA_FUTURA"
  | "DECISION_REQUERIDA"
  | "ADMINISTRADOR_NO_AUTORIZADO"
  | "DECISION_INVALIDA"
  | "DECISION_VENCIDA"
  | "PAGOS_DESHABILITADOS"
  | "TRANSACCION_REVERTIDA";

export type RechazoOperacion = Rechazo<MotivoRechazoOperacion>;

/** Administrador que autorizó la operación. */
export interface Autorizacion {
  readonly administrador: Direccion;
  readonly motivoHash: Hex;
}

interface OperacionBase {
  readonly operacionId: string;
  readonly contratoId: string;
  readonly instruccion: Instruccion;
  /** Ausente solo mientras el arriendo no existe (CREAR sin confirmar). */
  readonly leaseId?: string;
  /** `dueAt` que se envió on-chain, tomado del calendario del arriendo; solo pagos y mora. */
  readonly venceEn?: number;
  readonly autorizacion?: Autorizacion;
  readonly creadaEn: Date;
  readonly actualizadaEn: Date;
}

export interface OperacionPendiente extends OperacionBase, TransaccionPreparada {
  readonly estado: "PENDIENTE";
}

export interface OperacionConfirmada extends OperacionBase {
  readonly estado: "CONFIRMADA";
  readonly leaseId: string;
  readonly txHash: Hex;
  readonly bloque: number;
  readonly efecto: EfectoOperacion;
  readonly arriendo: ArriendoOnChain;
}

export interface OperacionRechazada extends OperacionBase, RechazoOperacion {
  readonly estado: "RECHAZADA";
  readonly txHash?: Hex;
}

export type OperacionArriendo = OperacionPendiente | OperacionConfirmada | OperacionRechazada;

/** Desenlace que el oráculo publica a la API (mensaje interno `oraculo.resultado-operacion`). */
export type ResultadoOperacion =
  | {
      readonly estado: "EJECUTADA";
      readonly operacionId: string;
      readonly contratoId: string;
      readonly operacion: TipoOperacion;
      readonly leaseId: string;
      readonly txHash: Hex;
      readonly bloque: number;
      readonly efecto: EfectoOperacion;
      readonly arriendo: ArriendoOnChain;
      readonly autorizador?: Direccion;
    }
  | ({
      readonly estado: "RECHAZADA";
      readonly operacionId: string;
      readonly contratoId: string;
      readonly operacion: TipoOperacion;
      readonly leaseId?: string;
      readonly txHash?: Hex;
    } & RechazoOperacion);

export function resultadoOperacion(operacion: OperacionConfirmada | OperacionRechazada): ResultadoOperacion {
  const { operacionId, contratoId, instruccion, leaseId } = operacion;
  const comun = { operacionId, contratoId, operacion: instruccion.operacion };
  if (operacion.estado === "RECHAZADA") {
    const { motivo, detalle, txHash } = operacion;
    return {
      ...comun,
      estado: "RECHAZADA",
      motivo,
      detalle,
      ...(leaseId ? { leaseId } : {}),
      ...(txHash ? { txHash } : {}),
    };
  }
  const { txHash, bloque, efecto, arriendo, autorizacion } = operacion;
  return {
    ...comun,
    estado: "EJECUTADA",
    leaseId: operacion.leaseId,
    txHash,
    bloque,
    efecto,
    arriendo,
    ...(autorizacion ? { autorizador: autorizacion.administrador } : {}),
  };
}

/** ¿La solicitud repite la operación ya registrada con su `operacionId`, o trae otro contenido? */
export function mismaOperacion(
  registrada: Pick<SolicitudOperacion, "contratoId" | "instruccion">,
  solicitud: Pick<SolicitudOperacion, "contratoId" | "instruccion">,
): boolean {
  return (
    registrada.contratoId === solicitud.contratoId &&
    canonico(registrada.instruccion) === canonico(solicitud.instruccion)
  );
}

/** JSON con las claves ordenadas: la instrucción vuelve de PostgreSQL (jsonb) con otro orden. */
const canonico = (valor: unknown): string =>
  JSON.stringify(valor, (_, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
