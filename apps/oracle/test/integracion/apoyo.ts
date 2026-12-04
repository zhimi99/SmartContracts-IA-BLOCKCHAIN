import { randomUUID } from "node:crypto";
import {
  type Account,
  createPublicClient,
  createTestClient,
  createWalletClient,
  defineChain,
  hashTypedData,
  http,
  keccak256,
  type PublicClient,
  stringToHex,
  toHex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { inject } from "vitest";
import type { Configuracion } from "../../src/config.js";
import {
  type Instruccion,
  requiereDecision,
  type SolicitudOperacion,
  type TerminosArriendo,
} from "../../src/domain/arriendo.js";
import {
  type CodigoDecision,
  Decision,
  type Hex,
  type SolicitudAtestacion,
  type SolicitudRevocacion,
  TipoDocumento,
} from "../../src/domain/modelos.js";
import {
  codificarParametros,
  dominioAdministracion,
  dominioIdp,
  mensajeDecision,
  mensajeDecisionArriendo,
  mensajeResultado,
  mensajeRevocacion,
  TIPOS_DECISION,
  TIPOS_DECISION_ARRIENDO,
  TIPOS_RESULTADO,
  TIPOS_REVOCACION,
} from "../../src/infrastructure/firma/verificador-eip712.js";
import { CuentaOraculo } from "../../src/infrastructure/ledger/cuenta-oraculo.js";
import { LedgerLeaseManager } from "../../src/infrastructure/ledger/ledger-arriendos.js";
import { LedgerEas } from "../../src/infrastructure/ledger/ledger-eas.js";
import { claveAnvil, cuentaAnvil } from "./entorno.js";

export const entorno = () => inject("entorno");

/**
 * Cuentas de anvil: 0 desplegador, 1 oráculo (rol ORACLE), 2 administrador BEMANI on-chain, 3 IDP, 4 sin
 * rol y 5 cuenta custodiada de un administrador que firma revisiones y revocaciones.
 */
export const ORACULO = cuentaAnvil(1);
export const IDP = cuentaAnvil(3);
export const SIN_ROL = cuentaAnvil(4);
export const ADMINISTRADOR = cuentaAnvil(5);

export function cadena() {
  const { chainId, rpcUrl } = entorno();
  return defineChain({
    id: chainId,
    name: "anvil",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
  });
}

export function clientePublico(): PublicClient {
  return createPublicClient({ chain: cadena(), transport: http(entorno().rpcUrl), pollingInterval: 100 });
}

export function clienteDePrueba() {
  return createTestClient({ chain: cadena(), mode: "anvil", transport: http(entorno().rpcUrl) });
}

export function cuentaOraculo(cuenta: Account = ORACULO, esperaConfirmacionMs = 10_000): CuentaOraculo {
  return new CuentaOraculo({
    publico: clientePublico(),
    billetera: createWalletClient({ chain: cadena(), transport: http(entorno().rpcUrl), account: cuenta }),
    cuenta,
    cadena: cadena(),
    esperaConfirmacionMs,
  });
}

export function ledger(cuenta: Account = ORACULO, esperaConfirmacionMs = 10_000): LedgerEas {
  const { eas, esquemaDocumento } = entorno();
  return new LedgerEas(cuentaOraculo(cuenta, esperaConfirmacionMs), { eas, esquema: esquemaDocumento });
}

export function ledgerArriendos(cuenta: Account = ORACULO): LedgerLeaseManager {
  return new LedgerLeaseManager(cuentaOraculo(cuenta), entorno().leaseManager);
}

export function configuracion(cambios: Partial<Configuracion> = {}): Configuracion {
  const e = entorno();
  return {
    rpcUrl: e.rpcUrl,
    chainId: e.chainId,
    eas: e.eas,
    esquemaDocumento: e.esquemaDocumento,
    leaseManager: e.leaseManager,
    firma: { tipo: "local", clavePrivada: claveAnvil(1) },
    firmantesIdp: [IDP.address],
    administradores: [ADMINISTRADOR.address],
    antiguedadMaximaSegundos: 3_600,
    toleranciaFuturoSegundos: 120,
    plazoRevisionSegundos: 30 * 86_400,
    esperaConfirmacionMs: 10_000,
    vigenciaDias: {},
    // El ciclo de vida completo recorre pagos, mora y multas: el despliegue de pruebas incluye el módulo.
    pagosHabilitados: true,
    databaseUrl: e.databaseUrl,
    redisUrl: e.redisUrl,
    puerto: 18_081,
    nivelRegistro: "silent",
    ...cambios,
  };
}

const ahora = () => Math.floor(Date.now() / 1000);

/** Solicitud firmada por la cuenta IDP de anvil, como la produciría el motor IDP. */
export async function solicitudFirmada(
  emitidoEn = ahora(),
  decision: CodigoDecision = Decision.APROBADO,
  receptor: Hex = privateKeyToAccount(generatePrivateKey()).address,
): Promise<SolicitudAtestacion> {
  const documentoId = randomUUID();
  const resultado = {
    docHash: keccak256(stringToHex(`documento ${documentoId}`)),
    tipo: TipoDocumento.ROL_DE_PAGOS,
    score: decision === Decision.APROBADO ? 9_300 : 7_800,
    modelVersion: stringToHex("claude-opus-5-5/p1", { size: 32 }),
    decision,
    emitidoEn,
  };
  const firma = await IDP.signTypedData({
    domain: dominioIdp(entorno().chainId),
    types: TIPOS_RESULTADO,
    primaryType: "ResultadoValidacion",
    message: mensajeResultado(resultado),
  });
  // Receptor nuevo por solicitud, salvo que se indique: cada prueba cuenta solo sus propias atestaciones.
  return { id: randomUUID(), documentoId, receptor, resultado, firma };
}

/** Resultado en revisión humana con la aprobación firmada por la cuenta custodiada del administrador. */
export async function solicitudRevisada(firmante: Account = ADMINISTRADOR): Promise<SolicitudAtestacion> {
  const solicitud = await solicitudFirmada(ahora() - 3 * 86_400, Decision.REVISION_HUMANA);
  const decision = {
    docHash: solicitud.resultado.docHash,
    resultadoDigest: hashTypedData({
      domain: dominioIdp(entorno().chainId),
      types: TIPOS_RESULTADO,
      primaryType: "ResultadoValidacion",
      message: mensajeResultado(solicitud.resultado),
    }),
    decision: Decision.APROBADO,
    motivoHash: keccak256(stringToHex("Ingresos confirmados con el empleador")),
    decididoEn: ahora(),
  } as const;
  const firma = await firmar(firmante, {
    domain: dominioAdministracion(entorno().chainId),
    types: TIPOS_DECISION,
    primaryType: "DecisionRevision",
    message: mensajeDecision({ ...decision, firma: "0x" }),
  });
  return { ...solicitud, decisionAdministrador: { ...decision, firma } };
}

/** Revocación de una atestación firmada por la cuenta custodiada del administrador. */
export async function solicitudRevocacion(
  documentoId: string,
  easUid: Hex,
  docHash: Hex,
): Promise<SolicitudRevocacion> {
  const revocacion = {
    id: randomUUID(),
    documentoId,
    easUid,
    docHash,
    motivoHash: keccak256(stringToHex("Documento reportado como extraviado")),
    decididoEn: ahora(),
    firma: "0x",
  } as const;
  const firma = await firmar(ADMINISTRADOR, {
    domain: dominioAdministracion(entorno().chainId),
    types: TIPOS_REVOCACION,
    primaryType: "RevocacionAtestacion",
    message: mensajeRevocacion(revocacion),
  });
  return { ...revocacion, firma };
}

/** Mensaje `oraculo.operar-arriendo` ya convertido; con la decisión del administrador si la operación la exige. */
export async function solicitudOperacion(
  contratoId: string,
  instruccion: Instruccion,
  leaseId?: string,
  firmante: Account = ADMINISTRADOR,
): Promise<SolicitudOperacion> {
  const solicitud = { id: randomUUID(), operacionId: randomUUID(), contratoId, instruccion };
  if (!requiereDecision(instruccion)) return solicitud;
  if (!leaseId) throw new Error("La decisión del administrador necesita el leaseId");
  const decision = {
    leaseId,
    parametrosHash: keccak256(codificarParametros(instruccion)),
    motivoHash: keccak256(stringToHex(`Decisión de prueba sobre ${instruccion.operacion}`)),
    decididoEn: ahora(),
  };
  const firma = await firmar(firmante, {
    domain: dominioAdministracion(entorno().chainId),
    types: TIPOS_DECISION_ARRIENDO,
    primaryType: "DecisionArriendo",
    message: mensajeDecisionArriendo(solicitud, decision),
  });
  return { ...solicitud, decisionAdministrador: { ...decision, firma } };
}

/** Firma EIP-712 `LeaseSignature` de una parte sobre los términos y el calendario (ADR 0026). */
export function firmaArriendo(
  parte: Account,
  leaseId: string,
  t: TerminosArriendo,
  calendario: readonly number[],
): Promise<Hex> {
  return firmar(parte, {
    domain: {
      name: "LeaseManager",
      version: "1",
      chainId: entorno().chainId,
      verifyingContract: entorno().leaseManager,
    },
    types: {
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
    },
    primaryType: "LeaseSignature",
    message: {
      leaseId: BigInt(leaseId),
      landlord: t.arrendador,
      tenant: t.arrendatario,
      rent: BigInt(t.canon),
      deposit: BigInt(t.deposito),
      startsAt: BigInt(t.inicio),
      endsAt: BigInt(t.fin),
      periods: t.periodos,
      graceDays: t.diasGracia,
      lateFeeBps: t.multaBps,
      policyVersion: t.versionPolitica,
      schedule: calendario.map(BigInt),
    },
  });
}

function firmar(cuenta: Account, datos: Parameters<NonNullable<Account["signTypedData"]>>[0]): Promise<Hex> {
  if (!cuenta.signTypedData) throw new Error("La cuenta no firma EIP-712");
  return cuenta.signTypedData(datos);
}

export const hexAleatorio = () => toHex(crypto.getRandomValues(new Uint8Array(32)));
