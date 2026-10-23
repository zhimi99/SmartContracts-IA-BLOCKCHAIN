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

export interface Ledger {
  /**
   * Simula y firma la transacción `attest` sin enviarla. Lanza `SimulacionRevertida` si el contrato la
   * rechazaría (por ejemplo, si la cuenta del oráculo perdió el rol ORACLE).
   */
  prepararAtestacion(datos: DatosAtestacion): Promise<TransaccionPreparada>;
  /** Igual que `prepararAtestacion`, para la transacción `revoke` de una atestación del oráculo. */
  prepararRevocacion(easUid: Hex): Promise<TransaccionPreparada>;
  difundir(transaccionFirmada: Hex): Promise<Difusion>;
  /** Recibo ya disponible, sin esperar. */
  buscarConfirmacion(txHash: Hex): Promise<Confirmacion | null>;
  /** Espera el recibo hasta el plazo del adaptador; `null` si no se minó a tiempo. */
  esperarConfirmacion(txHash: Hex): Promise<Confirmacion | null>;
}

export interface RepositorioAtestaciones {
  buscar(documentoId: string): Promise<Atestacion | null>;
  /** Inserta o actualiza y deja constancia del cambio en la bitácora de auditoría. */
  guardar(atestacion: Atestacion): Promise<void>;
}

export interface PublicadorResultados {
  /** Entrega al menos una vez: el consumidor aplica el resultado de forma idempotente. */
  publicar(resultado: ResultadoAtestacion): Promise<void>;
}

export interface Reloj {
  ahora(): Date;
}
