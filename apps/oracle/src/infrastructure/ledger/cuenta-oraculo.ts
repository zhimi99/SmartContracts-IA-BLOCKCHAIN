import {
  type Abi,
  type Account,
  BaseError,
  type Chain,
  ContractFunctionRevertedError,
  decodeErrorResult,
  keccak256,
  type PublicClient,
  type TransactionReceipt,
  TransactionReceiptNotFoundError,
  WaitForTransactionReceiptTimeoutError,
  type WalletClient,
} from "viem";
import { SimulacionRevertida } from "../../domain/errores.js";
import type { Direccion, Hex, TransaccionPreparada } from "../../domain/modelos.js";
import type { Difusion } from "../../domain/puertos.js";

export interface ConfiguracionCuenta {
  readonly publico: PublicClient;
  readonly billetera: WalletClient;
  /** Cuenta del oráculo con rol ORACLE; firma localmente (ADR 0008). */
  readonly cuenta: Account;
  readonly cadena: Chain;
  readonly esperaConfirmacionMs: number;
  /** Margen sobre el gas estimado, en porcentaje. */
  readonly margenGas?: number;
}

// Se comparan los mensajes del nodo y no las clases de viem: viem clasifica "already known" como
// NonceTooLowError, y tratarlo así haría firmar una segunda transacción con el nonce siguiente.
const YA_CONOCIDA = /already known|known transaction|already imported/i;
const NONCE_USADO = /nonce too low|nonce is too low/i;

/**
 * Transacciones de la cuenta del oráculo sobre Besu o anvil: legacy, simuladas y firmadas antes de enviarse
 * (ADR 0014). La comparten los adaptadores de EAS y del `LeaseManager`, que usan el mismo nonce.
 */
export class CuentaOraculo {
  constructor(private readonly c: ConfiguracionCuenta) {}

  get publico(): PublicClient {
    return this.c.publico;
  }

  /**
   * Simula la llamada y la firma con el nonce pendiente, sin enviarla. Lanza `SimulacionRevertida` si el
   * contrato la rechazaría; con `abi`, el mensaje nombra el error del contrato.
   */
  async firmar(destino: Direccion, data: Hex, abi?: Abi): Promise<TransaccionPreparada> {
    const { publico, cuenta } = this.c;

    let gas: bigint;
    try {
      gas = await publico.estimateGas({ account: cuenta, to: destino, data });
    } catch (error) {
      if (esReversion(error)) throw new SimulacionRevertida(resumen(error, abi));
      throw error;
    }
    const [nonce, gasPrice] = await Promise.all([
      publico.getTransactionCount({ address: cuenta.address, blockTag: "pending" }),
      publico.getGasPrice(),
    ]);
    const transaccionFirmada = await this.c.billetera.signTransaction({
      account: cuenta,
      chain: this.c.cadena,
      to: destino,
      data,
      nonce,
      gas: (gas * BigInt(100 + (this.c.margenGas ?? 20))) / 100n,
      gasPrice,
      type: "legacy",
    });
    return { txHash: keccak256(transaccionFirmada), transaccionFirmada };
  }

  async difundir(transaccionFirmada: Hex): Promise<Difusion> {
    try {
      await this.c.publico.sendRawTransaction({ serializedTransaction: transaccionFirmada });
      return "ENVIADA";
    } catch (error) {
      const mensaje = error instanceof Error ? error.message : String(error);
      if (YA_CONOCIDA.test(mensaje)) return "YA_CONOCIDA";
      if (NONCE_USADO.test(mensaje)) return "NONCE_CONSUMIDO";
      throw error;
    }
  }

  async buscarRecibo(txHash: Hex): Promise<TransactionReceipt | null> {
    try {
      return await this.c.publico.getTransactionReceipt({ hash: txHash });
    } catch (error) {
      if (error instanceof TransactionReceiptNotFoundError) return null;
      throw error;
    }
  }

  async esperarRecibo(txHash: Hex): Promise<TransactionReceipt | null> {
    try {
      return await this.c.publico.waitForTransactionReceipt({
        hash: txHash,
        timeout: this.c.esperaConfirmacionMs,
      });
    } catch (error) {
      if (error instanceof WaitForTransactionReceiptTimeoutError) return null;
      throw error;
    }
  }
}

function esReversion(error: unknown): boolean {
  if (!(error instanceof BaseError)) return false;
  return (
    error.walk((e) => e instanceof ContractFunctionRevertedError) !== null ||
    /revert|execution reverted/i.test(error.message)
  );
}

/** Mensaje corto de viem o, si el ABI lo conoce, el error del contrato con sus argumentos. */
function resumen(error: unknown, abi?: Abi): string {
  if (!(error instanceof BaseError)) return String(error);
  const datos = (
    error.walk((e) => typeof (e as { data?: unknown }).data === "string") as { data?: Hex } | null
  )?.data;
  if (abi && datos?.startsWith("0x") && datos.length >= 10) {
    try {
      const { errorName, args } = decodeErrorResult({ abi, data: datos });
      return `${errorName}(${(args ?? []).map(String).join(", ")})`;
    } catch {
      // Error que el ABI no declara: queda el mensaje de viem.
    }
  }
  return error.shortMessage;
}
