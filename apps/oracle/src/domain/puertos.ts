import type {
  Atestacion,
  Direccion,
  Hex,
  ResultadoAtestacion,
  ResultadoValidacion,
  TransaccionPreparada,
} from "./modelos.js";

export interface VerificadorFirma {
  /** Dirección que firmó el resultado. Lanza `FirmaInvalida` si la firma no se puede recuperar. */
  recuperarFirmante(resultado: ResultadoValidacion, firma: Hex): Promise<Direccion>;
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
  /** UID del evento `Attested`; ausente si la transacción revirtió. */
  readonly easUid?: Hex;
}

export interface Ledger {
  /**
   * Simula y firma la transacción `attest` sin enviarla. Lanza `SimulacionRevertida` si el contrato la
   * rechazaría (por ejemplo, si la cuenta del oráculo perdió el rol ORACLE).
   */
  prepararAtestacion(datos: DatosAtestacion): Promise<TransaccionPreparada>;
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
