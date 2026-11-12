import { hkdfSync } from "node:crypto";
import { encodeAbiParameters, hashTypedData, keccak256, parseAbiParameters, stringToHex } from "viem";
import { type PrivateKeyAccount, privateKeyToAccount } from "viem/accounts";
import { CODIGO_MOTIVO_TERMINACION, type Hex, type MensajeResultadoIdp } from "../../domain/modelos.js";
import type {
  Custodia,
  DecisionArriendoFirmable,
  DecisionRevisionFirmable,
  Firmado,
  FirmasEip712,
  ParametrosDecision,
  RevocacionFirmable,
  TerminosFirmables,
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

/** Decisión del administrador sobre una operación del arriendo (ADR 0016), como la verifica el oráculo. */
export const TIPOS_DECISION_ARRIENDO = {
  DecisionArriendo: [
    { name: "operacionId", type: "string" },
    { name: "leaseId", type: "uint256" },
    { name: "operacion", type: "uint8" },
    { name: "parametrosHash", type: "bytes32" },
    { name: "motivoHash", type: "bytes32" },
    { name: "decididoEn", type: "uint64" },
  ],
} as const;

/** `LEASE_TYPEHASH` del `LeaseManager`: lo que firma cada parte para aceptar los términos y el calendario. */
export const TIPOS_ARRIENDO = {
  LeaseSignature: [
    { name: "leaseId", type: "uint256" },
    { name: "landlord", type: "address" },
    { name: "tenant", type: "address" },
    { name: "rent", type: "uint128" },
    { name: "deposit", type: "uint128" },
    { name: "startsAt", type: "uint64" },
    { name: "endsAt", type: "uint64" },
    { name: "periods", type: "uint32" },
    { name: "graceDays", type: "uint16" },
    { name: "lateFeeBps", type: "uint16" },
    { name: "policyVersion", type: "uint32" },
    { name: "schedule", type: "uint64[]" },
  ],
} as const;

/** Dominio EIP-712 del `LeaseManager` (`__EIP712_init("LeaseManager", "1")`), con la dirección del proxy. */
export function dominioArriendo(chainId: number, leaseManager: Hex) {
  return { name: "LeaseManager", version: "1", chainId, verifyingContract: leaseManager } as const;
}

/** `abi.encode` de los parámetros on-chain, sin el `leaseId`: el mismo que codifica el oráculo. */
export function codificarParametros(parametros: ParametrosDecision): Hex {
  switch (parametros.operacion) {
    case "ACTIVAR":
      return "0x";
    case "REGISTRAR_PAGO":
      return encodeAbiParameters(parseAbiParameters("uint32 periodo, uint64 pagadoEn"), [
        parametros.periodo,
        BigInt(parametros.pagadoEn),
      ]);
    case "LIQUIDAR_DEUDA":
      return encodeAbiParameters(parseAbiParameters("uint128 monto"), [parametros.monto]);
    case "TERMINAR":
      return encodeAbiParameters(parseAbiParameters("uint8 motivo"), [
        CODIGO_MOTIVO_TERMINACION[parametros.motivo],
      ]);
  }
}

/** Orden del grupo de secp256k1: una clave privada válida está en [1, n - 1]. */
const ORDEN = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const SAL = "gobernanza/custodia/v1";

/**
 * Cuentas custodiadas derivadas con HKDF-SHA256 desde `API_SEMILLA_CUSTODIA` y el id del usuario (ADR 0018):
 * la misma semilla da siempre la misma dirección, sin guardar claves. Firma los actos EIP-712 del dominio
 * `GobernanzaBEMANI`, la aceptación de los términos del arriendo (`LeaseSignature`) y calcula los digest
 * que atan las decisiones a lo que deciden.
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

  async firmarArriendo(usuarioId: string, leaseManager: Hex, t: TerminosFirmables): Promise<Firmado> {
    const cuenta = this.cuenta(usuarioId);
    const firma = await cuenta.signTypedData({
      domain: dominioArriendo(this.chainId, leaseManager),
      types: TIPOS_ARRIENDO,
      primaryType: "LeaseSignature",
      message: {
        ...t,
        leaseId: BigInt(t.leaseId),
        startsAt: BigInt(t.startsAt),
        endsAt: BigInt(t.endsAt),
        schedule: t.schedule.map(BigInt),
      },
    });
    return { firma, firmante: cuenta.address };
  }

  async firmarDecisionArriendo(usuarioId: string, mensaje: DecisionArriendoFirmable): Promise<Firmado> {
    const cuenta = this.cuenta(usuarioId);
    const firma = await cuenta.signTypedData({
      domain: this.dominio("GobernanzaBEMANI"),
      types: TIPOS_DECISION_ARRIENDO,
      primaryType: "DecisionArriendo",
      message: { ...mensaje, leaseId: BigInt(mensaje.leaseId), decididoEn: BigInt(mensaje.decididoEn) },
    });
    return { firma, firmante: cuenta.address };
  }

  hashParametrosArriendo(parametros: ParametrosDecision): Hex {
    return keccak256(codificarParametros(parametros));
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
