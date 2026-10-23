import { randomUUID } from "node:crypto";
import {
  type Account,
  createPublicClient,
  createTestClient,
  createWalletClient,
  defineChain,
  http,
  keccak256,
  type PublicClient,
  stringToHex,
  toHex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { inject } from "vitest";
import type { Configuracion } from "../../src/config.js";
import { Decision, type SolicitudAtestacion, TipoDocumento } from "../../src/domain/modelos.js";
import {
  dominioIdp,
  mensajeResultado,
  TIPOS_RESULTADO,
} from "../../src/infrastructure/firma/verificador-eip712.js";
import { LedgerEas } from "../../src/infrastructure/ledger/ledger-eas.js";
import { claveAnvil, cuentaAnvil } from "./entorno.js";

export const entorno = () => inject("entorno");

/** Cuentas de anvil: 0 desplegador, 1 oráculo (rol ORACLE), 2 administrador, 3 IDP, 4 sin rol. */
export const ORACULO = cuentaAnvil(1);
export const IDP = cuentaAnvil(3);
export const SIN_ROL = cuentaAnvil(4);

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
    antiguedadMaximaSegundos: 3_600,
    toleranciaFuturoSegundos: 120,
    esperaConfirmacionMs: 10_000,
    vigenciaDias: {},
    databaseUrl: e.databaseUrl,
    redisUrl: e.redisUrl,
    puerto: 18_081,
    nivelRegistro: "silent",
    ...cambios,
  };
}

/** Solicitud firmada por la cuenta IDP de anvil, como la produciría el motor IDP. */
export async function solicitudFirmada(
  emitidoEn = Math.floor(Date.now() / 1000),
): Promise<SolicitudAtestacion> {
  const documentoId = randomUUID();
  const resultado = {
    docHash: keccak256(stringToHex(`documento ${documentoId}`)),
    tipo: TipoDocumento.ROL_DE_PAGOS,
    score: 9_300,
    modelVersion: stringToHex("claude-opus-5-5/p1", { size: 32 }),
    decision: Decision.APROBADO,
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

export const hexAleatorio = () => toHex(crypto.getRandomValues(new Uint8Array(32)));
