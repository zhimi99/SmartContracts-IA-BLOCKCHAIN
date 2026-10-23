import { hkdfSync } from "node:crypto";
import { hashTypedData, keccak256, stringToHex } from "viem";
import { type PrivateKeyAccount, privateKeyToAccount } from "viem/accounts";
import type { Hex, MensajeResultadoIdp } from "../../domain/modelos.js";
import type {
  Custodia,
  DecisionRevisionFirmable,
  Firmado,
  FirmasEip712,
  RevocacionFirmable,
} from "../../domain/puertos.js";

/** Tipos EIP-712 del IDP y de los actos del administrador: los mismos que verifica el oráculo (ADR 0015). */
export const TIPOS_RESULTADO = {
  ResultadoValidacion: [
    { name: "docHash", type: "bytes32" },
    { name: "tipo", type: "uint8" },
    { name: "score", type: "uint16" },
    { name: "modelVersion", type: "bytes32" },
    { name: "decision", type: "uint8" },
    { name: "emitidoEn", type: "uint64" },
  ],
} as const;

export const TIPOS_DECISION = {
  DecisionRevision: [
    { name: "docHash", type: "bytes32" },
    { name: "resultadoDigest", type: "bytes32" },
    { name: "decision", type: "uint8" },
    { name: "motivoHash", type: "bytes32" },
    { name: "decididoEn", type: "uint64" },
  ],
} as const;

export const TIPOS_REVOCACION = {
  RevocacionAtestacion: [
    { name: "easUid", type: "bytes32" },
    { name: "docHash", type: "bytes32" },
    { name: "motivoHash", type: "bytes32" },
    { name: "decididoEn", type: "uint64" },
  ],
} as const;

/** Orden del grupo de secp256k1: una clave privada válida está en [1, n - 1]. */
const ORDEN = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const SAL = "gobernanza/custodia/v1";

/**
 * Cuentas custodiadas derivadas con HKDF-SHA256 desde `API_SEMILLA_CUSTODIA` y el id del usuario (ADR 0018):
 * la misma semilla da siempre la misma dirección, sin guardar claves. Firma los actos EIP-712 del dominio
 * `GobernanzaBEMANI` y calcula los digest que los atan al resultado del IDP.
 */
export class CustodiaHkdf implements Custodia, FirmasEip712 {
  private readonly cuentas = new Map<string, PrivateKeyAccount>();

  constructor(
    private readonly semilla: Uint8Array,
    private readonly chainId: number,
  ) {
    if (semilla.byteLength < 32) throw new Error("La semilla de custodia debe tener al menos 32 bytes");
  }

  direccion(usuarioId: string): Hex {
    return this.cuenta(usuarioId).address;
  }

  async firmarDecisionRevision(usuarioId: string, mensaje: DecisionRevisionFirmable): Promise<Firmado> {
    const cuenta = this.cuenta(usuarioId);
    const firma = await cuenta.signTypedData({
      domain: this.dominio("GobernanzaBEMANI"),
      types: TIPOS_DECISION,
      primaryType: "DecisionRevision",
      message: { ...mensaje, decididoEn: BigInt(mensaje.decididoEn) },
    });
    return { firma, firmante: cuenta.address };
  }

  async firmarRevocacion(usuarioId: string, mensaje: RevocacionFirmable): Promise<Firmado> {
    const cuenta = this.cuenta(usuarioId);
    const firma = await cuenta.signTypedData({
      domain: this.dominio("GobernanzaBEMANI"),
      types: TIPOS_REVOCACION,
      primaryType: "RevocacionAtestacion",
      message: { ...mensaje, decididoEn: BigInt(mensaje.decididoEn) },
    });
    return { firma, firmante: cuenta.address };
  }

  hashMotivo(motivo: string): Hex {
    return keccak256(stringToHex(motivo));
  }

  digestResultadoIdp(mensaje: MensajeResultadoIdp): Hex {
    return hashTypedData({
      domain: this.dominio("GobernanzaIDP"),
      types: TIPOS_RESULTADO,
      primaryType: "ResultadoValidacion",
      message: { ...mensaje, emitidoEn: BigInt(mensaje.emitidoEn) },
    });
  }

  private dominio(name: "GobernanzaBEMANI" | "GobernanzaIDP") {
    return { name, version: "1", chainId: this.chainId } as const;
  }

  private cuenta(usuarioId: string): PrivateKeyAccount {
    let cuenta = this.cuentas.get(usuarioId);
    if (!cuenta) {
      cuenta = privateKeyToAccount(derivarClave(this.semilla, usuarioId));
      this.cuentas.set(usuarioId, cuenta);
    }
    return cuenta;
  }
}

/** Clave secp256k1 del usuario; si cae fuera de rango (probabilidad ~2⁻¹²⁸) se deriva con un contador. */
export function derivarClave(semilla: Uint8Array, usuarioId: string): Hex {
  for (let contador = 0; ; contador++) {
    const info = contador === 0 ? usuarioId : `${usuarioId}#${contador}`;
    const clave = Buffer.from(hkdfSync("sha256", semilla, SAL, info, 32)).toString("hex");
    const valor = BigInt(`0x${clave}`);
    if (valor > 0n && valor < ORDEN) return `0x${clave}`;
  }
}
