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

export type EstadoContrato = "BORRADOR" | "VALIDADO" | "FIRMADO" | "ACTIVO" | "EN_MORA" | "TERMINADO";

/** Estado del arriendo en el `LeaseManager`: el del contrato desde que existe on-chain. */
export type EstadoArriendo = Exclude<EstadoContrato, "BORRADOR">;

/** Operaciones del `LeaseManager` que ejecuta el oráculo (ADR 0016). */
export type TipoOperacion =
  | "CREAR"
  | "FIRMAR"
  | "ACTIVAR"
  | "REGISTRAR_PAGO"
  | "MARCAR_MORA"
  | "LIQUIDAR_DEUDA"
  | "TERMINAR";

/** Códigos on-chain del `uint8 operacion` de `DecisionArriendo`: los mismos que en el oráculo. */
export const CODIGO_OPERACION: Readonly<Record<TipoOperacion, number>> = {
  CREAR: 1,
  FIRMAR: 2,
  ACTIVAR: 3,
  REGISTRAR_PAGO: 4,
  MARCAR_MORA: 5,
  LIQUIDAR_DEUDA: 6,
  TERMINAR: 7,
};

export type MotivoTerminacion = "FIN_DE_PLAZO" | "MUTUO_ACUERDO" | "INCUMPLIMIENTO";

/** `TerminationReason` del `LeaseManager`, en el mismo orden. */
export const CODIGO_MOTIVO_TERMINACION: Readonly<Record<MotivoTerminacion, number>> = {
  FIN_DE_PLAZO: 0,
  MUTUO_ACUERDO: 1,
  INCUMPLIMIENTO: 2,
};

/** Fecha de calendario `AAAA-MM-DD`. On-chain viaja como los segundos Unix de sus 00:00 UTC. */
export type Fecha = string;

export interface Vencimiento {
  /** Mes en que empieza el período, `AAAA-MM`. */
  readonly periodo: string;
  readonly vence: Fecha;
}

export type RolFirmante = "ARRENDADOR" | "ARRENDATARIO";

/** Firma de una parte confirmada on-chain (`LeaseSigned`). */
export interface FirmaParte {
  readonly rol: RolFirmante;
  readonly firmante: Hex;
  readonly txHash: Hex;
  readonly firmadoEn: Date;
}

/** Arriendo registrado en el `LeaseManager`, con su estado leído del último resultado aplicado. */
export interface ArriendoRegistrado {
  readonly leaseId: string;
  /** Transacción de `createLease`. */
  readonly txHash: Hex;
  readonly registradoEn: Date;
  readonly periodosPagados: number;
  /** Deuda por multas, en centavos. */
  readonly deuda: bigint;
  /** Bloque del último resultado aplicado: uno de un bloque anterior no pisa el estado. */
  readonly bloque: number;
}

/**
 * Contrato de arriendo (1 a 1 con el expediente). Montos en centavos de USD, que son las unidades del token
 * de garantía. Las direcciones son las cuentas custodiadas de las partes: nunca datos personales (ADR 0005).
 */
export interface Contrato {
  readonly id: string;
  readonly expedienteId: string;
  readonly estado: EstadoContrato;
  readonly canon: bigint;
  readonly deposito: bigint;
  readonly inicio: Fecha;
  readonly fin: Fecha;
  readonly diaDePago: number;
  readonly calendario: readonly Vencimiento[];
  readonly politicaVersion: number;
  readonly diasGracia: number;
  readonly multaBps: number;
  readonly arrendador: Hex;
  readonly arrendatario: Hex;
  /** UID EAS de los documentos atestados del arrendador y del arrendatario. */
  readonly atestaciones: readonly Hex[];
  readonly creadoPor: string;
  /** Rechazo del registro on-chain; solo en BORRADOR. */
  readonly motivoRechazo?: string;
  readonly arriendo?: ArriendoRegistrado;
  readonly firmas: readonly FirmaParte[];
  readonly creadoEn: Date;
  readonly actualizadoEn: Date;
}

/**
 * PENDIENTE_APROBACION: la pidió una parte y espera la decisión del administrador. ENVIADA: va al oráculo.
 * EJECUTADA y RECHAZADA: el desenlace.
 */
export type EstadoOperacion = "PENDIENTE_APROBACION" | "ENVIADA" | "EJECUTADA" | "RECHAZADA";

/** Lo que pide cada operación, en términos del contrato. */
export type ParametrosOperacion =
  | { readonly tipo: "CREAR" }
  | { readonly tipo: "FIRMAR"; readonly rol: RolFirmante }
  | { readonly tipo: "ACTIVAR"; readonly fechaRecepcion: Fecha; readonly referencia: string }
  | {
      readonly tipo: "REGISTRAR_PAGO";
      /** Índice del período en el calendario, desde 0. */
      readonly periodo: number;
      readonly monto: bigint;
      readonly fechaPago: Fecha;
      readonly referencia?: string;
    }
  | { readonly tipo: "MARCAR_MORA"; readonly periodo: number }
  | {
      readonly tipo: "LIQUIDAR_DEUDA";
      readonly monto: bigint;
      readonly fechaPago: Fecha;
      readonly referencia?: string;
    }
  | { readonly tipo: "TERMINAR"; readonly motivo: MotivoTerminacion };

/** Decisión del administrador sobre una operación; solo una aprobación se firma (`DecisionArriendo`). */
export interface DecisionOperacion {
  readonly adminId: string;
  readonly decision: DecisionHumana;
  readonly motivo: string;
  readonly motivoHash: Hex;
  readonly decididoEn: Date;
  readonly parametrosHash?: Hex;
  readonly firma?: Hex;
  readonly firmante?: Hex;
}

/** Lo que informan los eventos del `LeaseManager` en la transacción. Montos en centavos. */
export interface EfectoOperacion {
  readonly firmante?: Hex;
  readonly periodo?: number;
  readonly multa?: bigint;
  readonly aArrendador?: bigint;
  readonly aArrendatario?: bigint;
}

/** Una operación de negocio sobre el arriendo. Su `id` es el `operacionId` que recibe el oráculo (ADR 0016). */
export interface OperacionContrato {
  readonly id: string;
  readonly contratoId: string;
  readonly parametros: ParametrosOperacion;
  readonly estado: EstadoOperacion;
  /** Actor que la pidió, por ejemplo `usuario:<id>` o `sistema:vigilante-mora`. */
  readonly solicitadaPor: string;
  readonly decision?: DecisionOperacion;
  readonly txHash?: Hex;
  readonly bloque?: number;
  readonly efecto?: EfectoOperacion;
  readonly autorizador?: Hex;
  readonly motivoRechazo?: string;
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

// --- Catálogo de inmuebles y postulaciones (ADR 0028) ------------------------------------------------------

export type TipoInmueble = "DEPARTAMENTO" | "CASA" | "SUITE";

/** En calidad de qué publica el arrendador: dueño, empresa inmobiliaria o encargado del inmueble. */
export type CalidadArrendador = "PROPIETARIO" | "INMOBILIARIA" | "ENCARGADO";

/** PUBLICADO acepta postulaciones; PAUSADO lo oculta del catálogo; RESERVADO ya tiene un postulante aceptado. */
export type EstadoInmueble = "PUBLICADO" | "PAUSADO" | "RESERVADO";

/** Inmueble publicado en el catálogo. Su id es el `externalPropertyId` de los expedientes de sus postulaciones. */
export interface Inmueble {
  readonly id: string;
  /** `sub` del arrendador que lo publicó. */
  readonly arrendadorId: string;
  readonly calidad: CalidadArrendador;
  /** Nombre comercial de la inmobiliaria o del encargado; nunca llega a la cadena. */
  readonly anunciante?: string;
  readonly titulo: string;
  readonly descripcion: string;
  readonly tipo: TipoInmueble;
  readonly sector: string;
  readonly ciudad: string;
  /** Centavos de USD. */
  readonly canon: bigint;
  readonly deposito: bigint;
  readonly habitaciones: number;
  readonly banos: number;
  readonly areaM2: number;
  readonly capacidad: number;
  readonly amoblado: boolean;
  readonly admiteMascotas: boolean;
  readonly disponibleDesde: Fecha;
  readonly estado: EstadoInmueble;
  readonly creadoEn: Date;
  readonly actualizadoEn: Date;
}

/**
 * ENVIADA espera la verificación de documentos y la decisión del arrendador; ACEPTADA lleva el expediente a la
 * contratación; RECHAZADA y RETIRADA son finales.
 */
export type EstadoPostulacion = "ENVIADA" | "ACEPTADA" | "RECHAZADA" | "RETIRADA";

/** Postulación de un arrendatario a un inmueble; sus documentos viven en su expediente. */
export interface Postulacion {
  readonly id: string;
  readonly inmuebleId: string;
  readonly expedienteId: string;
  /** `sub` del arrendatario. */
  readonly postulanteId: string;
  readonly estado: EstadoPostulacion;
  readonly ocupantes: number;
  readonly mascotas: boolean;
  readonly fechaIngreso: Fecha;
  /** Ingreso mensual, nombre declarado y mensaje: cifrados con la clave del expediente (ADR 0005 y 0018). */
  readonly datosCifrados: Uint8Array;
  readonly motivoDecision?: string;
  readonly decididaEn?: Date;
  readonly creadaEn: Date;
  readonly actualizadaEn: Date;
}

/** Lo que el postulante declara y se guarda cifrado. */
export interface DatosPostulante {
  readonly nombreDeclarado: string;
  /** Centavos de USD. */
  readonly ingresoMensual: bigint;
  readonly mensaje?: string;
}

/** Comportamiento del arrendatario en contratos anteriores del módulo: insumo del puntaje BEMANI. */
export interface HistorialArrendatario {
  readonly contratos: number;
  readonly terminados: number;
  readonly enMora: number;
  /** Contratos con deuda (multas o canon impago) sin saldar. */
  readonly conDeuda: number;
  readonly pagosPuntuales: number;
  readonly pagosConMulta: number;
}
