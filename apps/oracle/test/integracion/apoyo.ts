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
  type CodigoDecision,
  Decision,
  type Hex,
  type SolicitudAtestacion,
  type SolicitudRevocacion,
  TipoDocumento,
} from "../../src/domain/modelos.js";
import {
  dominioAdministracion,
  dominioIdp,
  mensajeDecision,
  mensajeResultado,
  mensajeRevocacion,
  TIPOS_DECISION,
  TIPOS_RESULTADO,
  TIPOS_REVOCACION,
} from "../../src/infrastructure/firma/verificador-eip712.js";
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

export function ledger(cuenta: Account = ORACULO, esperaConfirmacionMs = 10_000): LedgerEas {
  const { eas, esquemaDocumento } = entorno();
  return new LedgerEas({
    publico: clientePublico(),
    billetera: createWalletClient({ chain: cadena(), transport: http(entorno().rpcUrl), account: cuenta }),
    cuenta,
    cadena: cadena(),
    eas,
    esquema: esquemaDocumento,
    esperaConfirmacionMs,
  });
}

export function configuracion(cambios: Partial<Configuracion> = {}): Configuracion {
  const e = entorno();
  return {
    rpcUrl: e.rpcUrl,
    chainId: e.chainId,
    eas: e.eas,
    esquemaDocumento: e.esquemaDocumento,
    clavePrivada: claveAnvil(1),
    firmantesIdp: [IDP.address],
    administradores: [ADMINISTRADOR.address],
    antiguedadMaximaSegundos: 3_600,
    toleranciaFuturoSegundos: 120,
    plazoRevisionSegundos: 30 * 86_400,
    esperaConfirmacionMs: 10_000,
    vigenciaDias: {},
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
  // Receptor nuevo por solicitud: cada prueba cuenta solo sus propias atestaciones.
  const receptor = privateKeyToAccount(generatePrivateKey()).address;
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

function firmar(cuenta: Account, datos: Parameters<NonNullable<Account["signTypedData"]>>[0]): Promise<Hex> {
  if (!cuenta.signTypedData) throw new Error("La cuenta no firma EIP-712");
  return cuenta.signTypedData(datos);
}

export const hexAleatorio = () => toHex(crypto.getRandomValues(new Uint8Array(32)));
