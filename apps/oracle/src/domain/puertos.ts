import type {
  Arriendo,
  ArriendoOnChain,
  DecisionArriendo,
  EfectoOperacion,
  Instruccion,
  InstruccionAutorizada,
  OperacionArriendo,
  ResultadoOperacion,
  SolicitudOperacion,
} from "./arriendo.js";
import type {
  Atestacion,
  DecisionAdministrador,
  Direccion,
  Hex,
  ResultadoAtestacion,
  ResultadoValidacion,
  SolicitudRevocacion,
  TransaccionPreparada,
} from "./modelos.js";

/** Firmas EIP-712. Cada método lanza `FirmaInvalida` si la firma no se puede recuperar. */
export interface VerificadorFirma {
  /** Dirección que firmó el resultado (motor IDP). */
  recuperarFirmante(resultado: ResultadoValidacion, firma: Hex): Promise<Direccion>;
  /** Digest EIP-712 del resultado del IDP, al que se ata la decisión del administrador. */
  digestResultado(resultado: ResultadoValidacion): Hex;
  /** Dirección que firmó la decisión de revisión. */
  recuperarRevisor(decision: DecisionAdministrador): Promise<Direccion>;
  /** Dirección que firmó la revocación. */
  recuperarRevocador(revocacion: SolicitudRevocacion): Promise<Direccion>;
  /** Dirección que firmó la decisión sobre una operación del arriendo (ADR 0016). */
  recuperarAutorizador(solicitud: SolicitudOperacion, decision: DecisionArriendo): Promise<Direccion>;
  /** keccak-256 de los parámetros on-chain de la instrucción, al que se ata la decisión del administrador. */
  hashParametros(instruccion: InstruccionAutorizada): Hex;
}

export interface DatosAtestacion {
  readonly receptor: Direccion;
  readonly resultado: ResultadoValidacion;
  /** Segundos Unix; 0 = sin vencimiento. */
  readonly vencimiento: number;
}

/** `ENVIADA` o `YA_CONOCIDA`: la transacción está en el mempool o ya se minó. */
export type Difusion = "ENVIADA" | "YA_CONOCIDA" | "NONCE_CONSUMIDO";

export interface Confirmacion {
  readonly exitosa: boolean;
  readonly bloque: number;
  /** UID del evento `Attested` o `Revoked` de la transacción; ausente si revirtió. */
  readonly easUid?: Hex;
}

/** Difusión y recibo de una transacción ya firmada; lo comparten los adaptadores de EAS y del LeaseManager. */
export interface Difusor<C> {
  difundir(transaccionFirmada: Hex): Promise<Difusion>;
  /** Recibo ya disponible, sin esperar. */
  buscarConfirmacion(txHash: Hex): Promise<C | null>;
  /** Espera el recibo hasta el plazo del adaptador; `null` si no se minó a tiempo. */
  esperarConfirmacion(txHash: Hex): Promise<C | null>;
}

export interface Ledger extends Difusor<Confirmacion> {
  /**
   * Simula y firma la transacción `attest` sin enviarla. Lanza `SimulacionRevertida` si el contrato la
   * rechazaría (por ejemplo, si la cuenta del oráculo perdió el rol ORACLE).
   */
  prepararAtestacion(datos: DatosAtestacion): Promise<TransaccionPreparada>;
  /** Igual que `prepararAtestacion`, para la transacción `revoke` de una atestación del oráculo. */
  prepararRevocacion(easUid: Hex): Promise<TransaccionPreparada>;
}

/** Llamada al `LeaseManager`: la instrucción y lo que el oráculo resolvió para ella. */
export interface DatosOperacion {
  readonly instruccion: Instruccion;
  /** Ausente solo en CREAR. */
  readonly leaseId?: string;
  /** `dueAt` del período según el calendario del arriendo; solo pagos y mora. */
  readonly venceEn?: number;
}

export interface ConfirmacionOperacion {
  /** Falso si revirtió o si el recibo no trae eventos del `LeaseManager`. */
  readonly exitosa: boolean;
  readonly bloque: number;
  /** Del evento `LeaseCreated`; solo en CREAR. */
  readonly leaseId?: string;
  readonly efecto: EfectoOperacion;
}

export interface LedgerArriendos extends Difusor<ConfirmacionOperacion> {
  /**
   * Simula y firma la llamada al `LeaseManager` sin enviarla. Lanza `SimulacionRevertida` si el contrato la
   * rechazaría, con el error del contrato en el mensaje.
   */
  prepararOperacion(datos: DatosOperacion): Promise<TransaccionPreparada>;
  /** Estado del arriendo en el bloque indicado, o en el último. */
  consultarArriendo(leaseId: string, bloque?: number): Promise<ArriendoOnChain>;
}

export interface RepositorioAtestaciones {
  buscar(documentoId: string): Promise<Atestacion | null>;
  /** Inserta o actualiza y deja constancia del cambio en la bitácora de auditoría. */
  guardar(atestacion: Atestacion): Promise<void>;
}

export interface RepositorioOperaciones {
  buscar(operacionId: string): Promise<OperacionArriendo | null>;
  /** Arriendo del contrato, si una operación CREAR ya se confirmó. */
  buscarArriendo(contratoId: string): Promise<Arriendo | null>;
  /** `operacionId` de la operación del contrato con su transacción en vuelo, si la hay. */
  buscarEnVuelo(contratoId: string): Promise<string | null>;
  /**
   * Inserta o actualiza y deja constancia del cambio en la bitácora de auditoría. Lanza `OperacionEnCurso` si
   * otra operación del contrato ya tiene su transacción en vuelo.
   */
  guardar(operacion: OperacionArriendo): Promise<void>;
}

export interface PublicadorOperaciones {
  /** Entrega al menos una vez: el consumidor aplica el resultado de forma idempotente por `operacionId`. */
  publicarOperacion(resultado: ResultadoOperacion): Promise<void>;
}

export interface PublicadorResultados {
  /** Entrega al menos una vez: el consumidor aplica el resultado de forma idempotente. */
  publicar(resultado: ResultadoAtestacion): Promise<void>;
}

export interface Reloj {
  ahora(): Date;
}
