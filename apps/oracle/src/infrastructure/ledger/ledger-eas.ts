import {
  type Account,
  BaseError,
  type Chain,
  ContractFunctionRevertedError,
  encodeAbiParameters,
  encodeFunctionData,
  keccak256,
  type PublicClient,
  parseAbiParameters,
  parseEventLogs,
  type TransactionReceipt,
  TransactionReceiptNotFoundError,
  WaitForTransactionReceiptTimeoutError,
  type WalletClient,
  zeroHash,
} from "viem";
import { SimulacionRevertida } from "../../domain/errores.js";
import type { Direccion, Hex, TransaccionPreparada } from "../../domain/modelos.js";
import type { Confirmacion, DatosAtestacion, Difusion, Ledger } from "../../domain/puertos.js";
import { ABI_EAS, ESQUEMA_DOCUMENTO } from "./abi-eas.js";

export interface ConfiguracionLedger {
  readonly publico: PublicClient;
  readonly billetera: WalletClient;
  /** Cuenta del oráculo con rol ORACLE; firma localmente (ADR 0008). */
  readonly cuenta: Account;
  readonly cadena: Chain;
  readonly eas: Direccion;
  /** UID del esquema `DocumentoValidado` registrado en EAS. */
  readonly esquema: Hex;
  readonly esperaConfirmacionMs: number;
  /** Margen sobre el gas estimado, en porcentaje. */
  readonly margenGas?: number;
}

// Se comparan los mensajes del nodo y no las clases de viem: viem clasifica "already known" como
// NonceTooLowError, y tratarlo así haría firmar una segunda atestación con el nonce siguiente.
const YA_CONOCIDA = /already known|known transaction|already imported/i;
const NONCE_USADO = /nonce too low|nonce is too low/i;

/** Atestaciones y revocaciones EAS con viem sobre Besu o anvil. Transacciones legacy firmadas antes de enviarse. */
export class LedgerEas implements Ledger {
  constructor(private readonly c: ConfiguracionLedger) {}

  async prepararAtestacion({
    receptor,
    resultado,
    vencimiento,
  }: DatosAtestacion): Promise<TransaccionPreparada> {
    const data = encodeFunctionData({
      abi: ABI_EAS,
      functionName: "attest",
      args: [
        {
          schema: this.c.esquema,
          data: {
            recipient: receptor,
            expirationTime: BigInt(vencimiento),
            revocable: true,
            refUID: zeroHash,
            data: codificarDocumento(resultado),
            value: 0n,
          },
        },
      ],
    });
    return this.firmar(data);
  }

  async prepararRevocacion(easUid: Hex): Promise<TransaccionPreparada> {
    const data = encodeFunctionData({
      abi: ABI_EAS,
      functionName: "revoke",
      args: [{ schema: this.c.esquema, data: { uid: easUid, value: 0n } }],
    });
    return this.firmar(data);
  }

  /** Simula la llamada a EAS y la firma con el nonce pendiente, sin enviarla. */
  private async firmar(data: Hex): Promise<TransaccionPreparada> {
    const { publico, cuenta } = this.c;

    let gas: bigint;
    try {
      gas = await publico.estimateGas({ account: cuenta, to: this.c.eas, data });
    } catch (error) {
      if (esReversion(error)) throw new SimulacionRevertida(resumen(error));
      throw error;
    }
    const [nonce, gasPrice] = await Promise.all([
      publico.getTransactionCount({ address: cuenta.address, blockTag: "pending" }),
      publico.getGasPrice(),
    ]);
    const transaccionFirmada = await this.c.billetera.signTransaction({
      account: cuenta,
      chain: this.c.cadena,
      to: this.c.eas,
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

  async buscarConfirmacion(txHash: Hex): Promise<Confirmacion | null> {
    try {
      return this.confirmacion(await this.c.publico.getTransactionReceipt({ hash: txHash }));
    } catch (error) {
      if (error instanceof TransactionReceiptNotFoundError) return null;
      throw error;
    }
  }

  async esperarConfirmacion(txHash: Hex): Promise<Confirmacion | null> {
    try {
      const recibo = await this.c.publico.waitForTransactionReceipt({
        hash: txHash,
        timeout: this.c.esperaConfirmacionMs,
      });
      return this.confirmacion(recibo);
    } catch (error) {
      if (error instanceof WaitForTransactionReceiptTimeoutError) return null;
      throw error;
    }
  }

  private confirmacion(recibo: TransactionReceipt): Confirmacion {
    const bloque = Number(recibo.blockNumber);
    if (recibo.status !== "success") return { exitosa: false, bloque };
    const [evento] = parseEventLogs({
      abi: ABI_EAS,
      eventName: ["Attested", "Revoked"],
      logs: recibo.logs,
    }).filter(
      (e) => e.address.toLowerCase() === this.c.eas.toLowerCase() && e.args.schemaUID === this.c.esquema,
    );
    return evento ? { exitosa: true, bloque, easUid: evento.args.uid } : { exitosa: false, bloque };
  }
}

/** `abi.encode` según el esquema `bytes32 docHash,uint8 docType,uint16 score,bytes32 modelVersion`. */
export function codificarDocumento(resultado: DatosAtestacion["resultado"]): Hex {
  return encodeAbiParameters(parseAbiParameters(ESQUEMA_DOCUMENTO), [
    resultado.docHash,
    resultado.tipo,
    resultado.score,
    resultado.modelVersion,
  ]);
}

function esReversion(error: unknown): boolean {
  if (!(error instanceof BaseError)) return false;
  return (
    error.walk((e) => e instanceof ContractFunctionRevertedError) !== null ||
    /revert|execution reverted/i.test(error.message)
  );
}

function resumen(error: unknown): string {
  return error instanceof BaseError ? error.shortMessage : String(error);
}
