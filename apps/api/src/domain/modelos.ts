/** Tipos del dominio de la API. Los nombres siguen `packages/api-contract/openapi.yaml`. */

export type Hex = `0x${string}`;

export type TipoDocumento =
  | "CEDULA"
  | "CONTRATO_ARRIENDO"
  | "ROL_DE_PAGOS"
  | "CERTIFICADO_PROPIEDAD"
  | "PLANILLA_SERVICIOS";

/** Códigos on-chain del tipo (`DocumentoValidado.tipo`, ADR 0007): solo se amplían al final. */
export const CODIGO_TIPO: Readonly<Record<TipoDocumento, number>> = {
  CEDULA: 1,
  CONTRATO_ARRIENDO: 2,
  ROL_DE_PAGOS: 3,
  CERTIFICADO_PROPIEDAD: 4,
  PLANILLA_SERVICIOS: 5,
};

export type RolParte = "ARRENDADOR" | "ARRENDATARIO" | "GARANTE";

export type EstadoExpediente =
  | "ABIERTO"
  | "EN_VALIDACION"
  | "APROBADO"
  | "RECHAZADO"
  | "CONTRATADO"
  | "CERRADO";

export type EstadoDocumento =
  | "RECIBIDO"
  | "PROCESANDO"
  | "APROBADO"
  | "REVISION_HUMANA"
  | "RECHAZADO"
  | "ATESTADO"
  | "REVOCADO";

export type DecisionIa = "APROBADO" | "REVISION_HUMANA" | "RECHAZADO";
export type DecisionHumana = "APROBADO" | "RECHAZADO";

/** Códigos de decisión del mensaje EIP-712 `ResultadoValidacion` (y de `DecisionRevision`). */
export const CODIGO_DECISION: Readonly<Record<DecisionIa, number>> = {
  APROBADO: 1,
  REVISION_HUMANA: 2,
  RECHAZADO: 3,
};

export interface Parte {
  readonly id: string;
  readonly expedienteId: string;
  readonly externalUserId: string;
  readonly rol: RolParte;
  /** Cuenta custodiada de la parte (ADR 0018): receptor de sus atestaciones. */
  readonly direccion: Hex;
  /** Nombre e identificación declarados, cifrados con la clave del expediente. */
  readonly datosDeclaradosCifrados?: Uint8Array;
  readonly creadoEn: Date;
}

export interface Expediente {
  readonly id: string;
  readonly externalPropertyId: string;
  readonly estado: EstadoExpediente;
  readonly politicaVersion: number;
  /** Actor que lo creó, por ejemplo `usuario:<id>` o `servicio:<cliente>`. */
  readonly creadoPor: string;
  readonly claveEnvuelta: Uint8Array;
  readonly creadoEn: Date;
  readonly actualizadoEn: Date;
  readonly partes: readonly Parte[];
}

export interface Atestacion {
  readonly easUid: Hex;
  readonly txHash: Hex;
  readonly bloque: number;
  readonly receptor: Hex;
  readonly revisor?: Hex;
  readonly atestadaEn: Date;
  readonly revocador?: Hex;
  readonly revocacionTx?: Hex;
  readonly revocacionBloque?: number;
  readonly revocadaEn?: Date;
}

export interface Documento {
  readonly id: string;
  readonly expedienteId: string;
  readonly parteId: string;
  readonly tipo: TipoDocumento;
  readonly estado: EstadoDocumento;
  /** SHA-256 del archivo: integridad del almacenamiento, nunca sale del módulo. */
  readonly sha256: Hex;
  readonly sal: Hex;
  /** `SHA-256(sal ‖ SHA-256(archivo))`: la huella que firma el IDP y atesta el oráculo (ADR 0018). */
  readonly huella: Hex;
  readonly mime: string;
  readonly tamano: number;
  readonly claveAlmacen: string;
  readonly motivoRechazo?: string;
  /** `ocurridoEn` del último resultado del oráculo aplicado. */
  readonly oraculoOcurridoEn?: Date;
  readonly atestacion?: Atestacion;
  readonly creadoEn: Date;
  readonly actualizadoEn: Date;
}

export interface Hallazgo {
  readonly campo: string;
  readonly severidad: "INFO" | "ADVERTENCIA" | "ERROR";
  readonly mensaje: string;
  readonly confianza?: number;
}

/** Mensaje EIP-712 `ResultadoValidacion` tal como lo firmó el IDP (dominio GobernanzaIDP v1). */
export interface MensajeResultadoIdp {
  readonly docHash: Hex;
  readonly tipo: number;
  readonly score: number;
  readonly modelVersion: Hex;
  readonly decision: number;
  readonly emitidoEn: number;
}

export interface RevisionHumana {
  readonly adminId: string;
  readonly decision: DecisionHumana;
  readonly motivo: string;
  readonly motivoHash: Hex;
  readonly decididoEn: Date;
  readonly firma?: Hex;
  readonly firmante?: Hex;
}

export interface Validacion {
  readonly id: string;
  readonly documentoId: string;
  readonly decision: DecisionIa;
  readonly score: number;
  readonly hallazgos: readonly Hallazgo[];
  /** Campos extraídos por el IDP, cifrados con la clave del expediente. */
  readonly camposCifrados: Uint8Array;
  readonly modelVersion: string;
  readonly emitidoEn: Date;
  readonly firma: Hex;
  readonly firmante: Hex;
  readonly mensajeFirmado: MensajeResultadoIdp;
  readonly creadaEn: Date;
  readonly revisionHumana?: RevisionHumana;
}

export type EstadoRevocacion = "SOLICITADA" | "CONFIRMADA" | "RECHAZADA";

export interface Revocacion {
  readonly id: string;
  readonly documentoId: string;
  readonly estado: EstadoRevocacion;
  readonly motivo: string;
  readonly motivoHash: Hex;
  readonly solicitadaPor: string;
  readonly decididoEn: Date;
  readonly firma: Hex;
  readonly firmante: Hex;
  readonly rechazoMotivo?: string;
  readonly rechazoDetalle?: string;
  readonly creadaEn: Date;
  readonly actualizadaEn: Date;
}

export interface SuscripcionWebhook {
  readonly id: string;
  readonly clienteId: string;
  readonly url: string;
  readonly eventos: readonly TipoEvento[];
  readonly secretoCifrado: Uint8Array;
  readonly activa: boolean;
  readonly creadaEn: Date;
}

export type TipoEvento =
  | "documento.validado"
  | "documento.requiere_revision"
  | "documento.rechazado"
  | "documento.revocado"
  | "expediente.aprobado"
  | "contrato.validado"
  | "contrato.firmado"
  | "contrato.activo"
  | "pago.registrado"
  | "contrato.en_mora"
  | "contrato.terminado";

/** Evento de dominio entregado por webhook (`EventoWebhook` del contrato): sin datos personales. */
export interface EventoDominio {
  readonly id: string;
  readonly type: TipoEvento;
  readonly occurredAt: string;
  readonly data: {
    readonly expedienteId: string;
    readonly externalPropertyId?: string;
    readonly documentoId?: string;
    readonly contratoId?: string;
  };
}

export interface EventoAuditoria {
  readonly id: string;
  readonly secuencia: number;
  readonly actor: string;
  readonly accion: string;
  readonly entidad: string;
  readonly ocurridoEn: Date;
  readonly hash: Hex;
  readonly prevHash: Hex | null;
}
