import { ConfirmacionPendiente } from "../domain/errores.js";
import type { TransaccionPreparada } from "../domain/modelos.js";
import type { Difusor } from "../domain/puertos.js";

export interface TransaccionConfirmada<C> {
  /** La transacción que se minó: la original o la que la reemplazó. */
  readonly transaccion: TransaccionPreparada;
  readonly confirmacion: C;
}

/**
 * Difunde una transacción ya persistida y espera su recibo (ADR 0014). Si el nonce se consumió sin que esa
 * transacción tenga recibo, pide a `reemplazar` una nueva, que el llamador firma y persiste antes de
 * difundirla. Lanza `ConfirmacionPendiente` si no se minó a tiempo, para que la cola reintente.
 */
export async function confirmarTransaccion<C>(
  ledger: Difusor<C>,
  transaccion: TransaccionPreparada,
  reemplazar: () => Promise<TransaccionPreparada>,
): Promise<TransaccionConfirmada<C>> {
  let actual = transaccion;
  if ((await ledger.difundir(actual.transaccionFirmada)) === "NONCE_CONSUMIDO") {
    // El nonce ya se usó: o esta transacción se minó, o la reemplazó otra y hay que firmar una nueva.
    if (!(await ledger.buscarConfirmacion(actual.txHash))) {
      actual = await reemplazar();
      await ledger.difundir(actual.transaccionFirmada);
    }
  }

  const confirmacion = await ledger.esperarConfirmacion(actual.txHash);
  if (!confirmacion) throw new ConfirmacionPendiente(actual.txHash);
  return { transaccion: actual, confirmacion };
}
