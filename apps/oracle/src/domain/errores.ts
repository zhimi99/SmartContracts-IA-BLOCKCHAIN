import type { Hex } from "./modelos.js";

export class FirmaInvalida extends Error {
  override readonly name = "FirmaInvalida";
}

/** El contrato rechazaría la transacción: no tiene sentido reintentarla igual. */
export class SimulacionRevertida extends Error {
  override readonly name = "SimulacionRevertida";
}

/** La transacción sigue sin minarse: error transitorio, el trabajo se reintenta y la vuelve a difundir. */
export class ConfirmacionPendiente extends Error {
  override readonly name = "ConfirmacionPendiente";

  constructor(readonly txHash: Hex) {
    super(`La transacción ${txHash} aún no tiene recibo`);
  }
}

/**
 * Otra operación del mismo contrato tiene su transacción en vuelo: error transitorio, la cola reintenta cuando
 * esa se confirme o se rechace (ADR 0016).
 */
export class OperacionEnCurso extends Error {
  override readonly name = "OperacionEnCurso";

  constructor(
    readonly contratoId: string,
    readonly enVuelo: string,
  ) {
    super(`La operación ${enVuelo} del contrato ${contratoId} todavía tiene su transacción en vuelo`);
  }
}
