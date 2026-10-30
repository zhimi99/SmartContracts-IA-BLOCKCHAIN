import {
  getAddress,
  isAddressEqual,
  type LocalAccount,
  parseTransaction,
  recoverTransactionAddress,
  type TransactionSerializable,
  type TransactionSerializedLegacy,
} from "viem";
import { toAccount } from "viem/accounts";
import type { Direccion, Hex } from "../../domain/modelos.js";
import type { ClienteVault } from "./cliente-vault.js";

export interface OpcionesCuentaVault {
  readonly cliente: ClienteVault;
  /** Punto de montaje del plugin `firmante-eth` (ADR 0021). */
  readonly montaje: string;
  readonly clave: string;
  readonly chainId: number;
}

/** La firma que devolvió Vault no corresponde a la transacción pedida o a la cuenta del oráculo. */
export class FirmaVaultInvalida extends Error {
  override readonly name = "FirmaVaultInvalida";
}

interface RespuestaFirma {
  readonly transaccion_firmada: Hex;
  readonly hash: Hex;
  readonly direccion: Direccion;
}

/**
 * Cuenta de viem cuya clave vive en Vault: firma transacciones legacy con el plugin `firmante-eth` y comprueba que
 * Vault firmó exactamente lo pedido y con la cuenta esperada. No firma mensajes ni datos tipados: el oráculo solo
 * envía transacciones, y la política de Vault tampoco se lo permitiría.
 */
export async function crearCuentaVault(o: OpcionesCuentaVault): Promise<LocalAccount> {
  const base = `${o.montaje}/claves/${o.clave}`;
  const leida = await o.cliente.leer<{ direccion?: Direccion } | undefined>(base);
  if (!leida?.direccion) throw new FirmaVaultInvalida(`Vault no tiene la clave ${base}`);
  // El plugin responde en minúsculas; el resto del oráculo usa la forma con checksum (EIP-55).
  const direccion = getAddress(leida.direccion);

  return toAccount({
    address: direccion,
    async signTransaction(tx: TransactionSerializable) {
      const legacy = comoLegacy(tx, o.chainId);
      const firmada = await o.cliente.escribir<RespuestaFirma>(`${base}/firmar`, {
        chain_id: o.chainId,
        nonce: legacy.nonce,
        gas: legacy.gas.toString(),
        gas_price: legacy.gasPrice.toString(),
        destino: legacy.to,
        data: legacy.data,
      });
      await comprobar(firmada.transaccion_firmada, legacy, o.chainId, direccion);
      return firmada.transaccion_firmada;
    },
    async signMessage() {
      throw new FirmaVaultInvalida("La cuenta del oráculo en Vault solo firma transacciones");
    },
    async signTypedData() {
      throw new FirmaVaultInvalida("La cuenta del oráculo en Vault solo firma transacciones");
    },
  });
}

interface Legacy {
  readonly nonce: number;
  readonly gas: bigint;
  readonly gasPrice: bigint;
  readonly to: Direccion;
  readonly data: Hex;
}

/** Lo que el plugin firma: legacy EIP-155, sin valor, hacia un contrato y en la cadena configurada. */
function comoLegacy(tx: TransactionSerializable, chainId: number): Legacy {
  if (tx.type !== undefined && tx.type !== "legacy") {
    throw new FirmaVaultInvalida(`Vault solo firma transacciones legacy, no ${tx.type}`);
  }
  if (tx.chainId !== chainId) throw new FirmaVaultInvalida(`chainId ${tx.chainId} distinto de ${chainId}`);
  if (tx.value) throw new FirmaVaultInvalida("El oráculo no transfiere valor");
  if (!tx.to) throw new FirmaVaultInvalida("El oráculo no despliega contratos");
  if (tx.nonce === undefined || tx.gas === undefined || tx.gasPrice === undefined) {
    throw new FirmaVaultInvalida("Faltan nonce, gas o gasPrice: CuentaOraculo los fija antes de firmar");
  }
  return { nonce: tx.nonce, gas: tx.gas, gasPrice: tx.gasPrice, to: tx.to, data: tx.data ?? "0x" };
}

/** Defensa en profundidad: Vault o la red no pueden cambiar la transacción ni la cuenta sin que se note. */
async function comprobar(
  serializada: Hex,
  pedida: Legacy,
  chainId: number,
  direccion: Direccion,
): Promise<void> {
  const tx = parseTransaction(serializada);
  const coincide =
    tx.type === "legacy" &&
    tx.chainId === chainId &&
    tx.nonce === pedida.nonce &&
    tx.gas === pedida.gas &&
    tx.gasPrice === pedida.gasPrice &&
    tx.to !== undefined &&
    tx.to !== null &&
    isAddressEqual(tx.to, pedida.to) &&
    (tx.data ?? "0x").toLowerCase() === pedida.data.toLowerCase() &&
    !tx.value;
  if (!coincide) throw new FirmaVaultInvalida("Vault devolvió una transacción distinta de la pedida");
  const firmante = await recoverTransactionAddress({
    serializedTransaction: serializada as TransactionSerializedLegacy,
  });
  if (!isAddressEqual(firmante, direccion)) {
    throw new FirmaVaultInvalida(`Vault firmó con ${firmante} y no con ${direccion}`);
  }
}
