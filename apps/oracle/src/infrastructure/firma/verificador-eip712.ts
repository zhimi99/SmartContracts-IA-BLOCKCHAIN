import {
  encodeAbiParameters,
  hashTypedData,
  keccak256,
  parseAbiParameters,
  recoverTypedDataAddress,
} from "viem";
import {
  CodigoOperacion,
  type DecisionArriendo,
  type InstruccionAutorizada,
  MotivoTerminacion,
  type SolicitudOperacion,
} from "../../domain/arriendo.js";
import { FirmaInvalida } from "../../domain/errores.js";
import type {
  DecisionAdministrador,
  Direccion,
  Hex,
  ResultadoValidacion,
  SolicitudRevocacion,
} from "../../domain/modelos.js";
import type { VerificadorFirma } from "../../domain/puertos.js";

/** Tipos EIP-712 del motor IDP (`services/idp/src/idp/infrastructure/firmante_eip712.py`). */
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

/** Tipos EIP-712 de los actos firmados por un administrador (ADR 0015). */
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

/** Decisión del administrador sobre una operación del arriendo (ADR 0016). */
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

export function dominioIdp(chainId: number) {
  return { name: "GobernanzaIDP", version: "1", chainId } as const;
}

export function dominioAdministracion(chainId: number) {
  return { name: "GobernanzaBEMANI", version: "1", chainId } as const;
}

export function mensajeResultado(resultado: ResultadoValidacion) {
  return { ...resultado, emitidoEn: BigInt(resultado.emitidoEn) };
}

export function mensajeDecision({ firma: _, ...decision }: DecisionAdministrador) {
  return { ...decision, decididoEn: BigInt(decision.decididoEn) };
}

export function mensajeRevocacion({ easUid, docHash, motivoHash, decididoEn }: SolicitudRevocacion) {
  return { easUid, docHash, motivoHash, decididoEn: BigInt(decididoEn) };
}

export function mensajeDecisionArriendo(
  { operacionId, instruccion }: Pick<SolicitudOperacion, "operacionId" | "instruccion">,
  decision: Omit<DecisionArriendo, "firma">,
) {
  return {
    operacionId,
    leaseId: BigInt(decision.leaseId),
    operacion: CodigoOperacion[instruccion.operacion],
    parametrosHash: decision.parametrosHash,
    motivoHash: decision.motivoHash,
    decididoEn: BigInt(decision.decididoEn),
  };
}

/** `abi.encode` de los parámetros de la llamada on-chain, sin el `leaseId` (ADR 0016). */
export function codificarParametros(instruccion: InstruccionAutorizada): Hex {
  switch (instruccion.operacion) {
    case "ACTIVAR":
      return "0x";
    case "REGISTRAR_PAGO":
      return encodeAbiParameters(parseAbiParameters("uint32 periodo, uint64 pagadoEn"), [
        instruccion.periodo,
        BigInt(instruccion.pagadoEn),
      ]);
    case "LIQUIDAR_DEUDA":
      return encodeAbiParameters(parseAbiParameters("uint128 monto"), [BigInt(instruccion.monto)]);
    case "TERMINAR":
      return encodeAbiParameters(parseAbiParameters("uint8 motivo"), [MotivoTerminacion[instruccion.motivo]]);
  }
}

export class VerificadorEip712 implements VerificadorFirma {
  constructor(private readonly chainId: number) {}

  recuperarFirmante(resultado: ResultadoValidacion, firma: Hex): Promise<Direccion> {
    return recuperar(() =>
      recoverTypedDataAddress({
        domain: dominioIdp(this.chainId),
        types: TIPOS_RESULTADO,
        primaryType: "ResultadoValidacion",
        message: mensajeResultado(resultado),
        signature: firma,
      }),
    );
  }

  digestResultado(resultado: ResultadoValidacion): Hex {
    return hashTypedData({
      domain: dominioIdp(this.chainId),
      types: TIPOS_RESULTADO,
      primaryType: "ResultadoValidacion",
      message: mensajeResultado(resultado),
    });
  }

  recuperarRevisor(decision: DecisionAdministrador): Promise<Direccion> {
    return recuperar(() =>
      recoverTypedDataAddress({
        domain: dominioAdministracion(this.chainId),
        types: TIPOS_DECISION,
        primaryType: "DecisionRevision",
        message: mensajeDecision(decision),
        signature: decision.firma,
      }),
    );
  }

  recuperarRevocador(revocacion: SolicitudRevocacion): Promise<Direccion> {
    return recuperar(() =>
      recoverTypedDataAddress({
        domain: dominioAdministracion(this.chainId),
        types: TIPOS_REVOCACION,
        primaryType: "RevocacionAtestacion",
        message: mensajeRevocacion(revocacion),
        signature: revocacion.firma,
      }),
    );
  }

  recuperarAutorizador(solicitud: SolicitudOperacion, decision: DecisionArriendo): Promise<Direccion> {
    return recuperar(() =>
      recoverTypedDataAddress({
        domain: dominioAdministracion(this.chainId),
        types: TIPOS_DECISION_ARRIENDO,
        primaryType: "DecisionArriendo",
        message: mensajeDecisionArriendo(solicitud, decision),
        signature: decision.firma,
      }),
    );
  }

  hashParametros(instruccion: InstruccionAutorizada): Hex {
    return keccak256(codificarParametros(instruccion));
  }
}

async function recuperar(recuperacion: () => Promise<Direccion>): Promise<Direccion> {
  try {
    return await recuperacion();
  } catch (error) {
    throw new FirmaInvalida(`No se pudo recuperar el firmante: ${(error as Error).message.split("\n")[0]}`);
  }
}
