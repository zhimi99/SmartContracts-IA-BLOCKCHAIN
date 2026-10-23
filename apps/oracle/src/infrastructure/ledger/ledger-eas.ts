import {
  encodeAbiParameters,
  encodeFunctionData,
  parseAbiParameters,
  parseEventLogs,
  type TransactionReceipt,
  zeroHash,
} from "viem";
import type { Direccion, Hex, TransaccionPreparada } from "../../domain/modelos.js";
import type { Confirmacion, DatosAtestacion, Difusion, Ledger } from "../../domain/puertos.js";
import { ABI_EAS, ESQUEMA_DOCUMENTO } from "./abi-eas.js";
import type { CuentaOraculo } from "./cuenta-oraculo.js";

export interface ConfiguracionLedger {
  readonly eas: Direccion;
  /** UID del esquema `DocumentoValidado` registrado en EAS. */
  readonly esquema: Hex;
}

/** Atestaciones y revocaciones EAS firmadas con la cuenta del oráculo. */
export class LedgerEas implements Ledger {
  constructor(
    private readonly cuenta: CuentaOraculo,
    private readonly c: ConfiguracionLedger,
  ) {}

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
    return this.cuenta.firmar(this.c.eas, data);
  }

  async prepararRevocacion(easUid: Hex): Promise<TransaccionPreparada> {
    const data = encodeFunctionData({
      abi: ABI_EAS,
      functionName: "revoke",
      args: [{ schema: this.c.esquema, data: { uid: easUid, value: 0n } }],
    });
    return this.cuenta.firmar(this.c.eas, data);
  }

  difundir(transaccionFirmada: Hex): Promise<Difusion> {
    return this.cuenta.difundir(transaccionFirmada);
  }

  async buscarConfirmacion(txHash: Hex): Promise<Confirmacion | null> {
    const recibo = await this.cuenta.buscarRecibo(txHash);
    return recibo && this.confirmacion(recibo);
  }

  async esperarConfirmacion(txHash: Hex): Promise<Confirmacion | null> {
    const recibo = await this.cuenta.esperarRecibo(txHash);
    return recibo && this.confirmacion(recibo);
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
