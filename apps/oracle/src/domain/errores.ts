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
