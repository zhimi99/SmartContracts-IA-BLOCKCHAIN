import {
  createWalletClient,
  custom,
  defineChain,
  keccak256,
  parseTransaction,
  serializeTransaction,
  stringToHex,
  type TransactionSerializedLegacy,
  toHex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";
import { ClienteVault, ErrorVault } from "../../src/infrastructure/firma/cliente-vault.js";
import { crearCuentaVault, FirmaVaultInvalida } from "../../src/infrastructure/firma/cuenta-vault.js";

const CHAIN_ID = 31337;
const EAS = "0x4200000000000000000000000000000000000021";
const clave = (rol: string) => keccak256(stringToHex(`gobernanza/vector-de-prueba/${rol}`));
const ORACULO = privateKeyToAccount(clave("oraculo"));
const OTRA = privateKeyToAccount(clave("otra"));

interface Peticion {
  readonly metodo: string;
  readonly ruta: string;
  readonly token: string | null;
  readonly cuerpo: Record<string, unknown> | undefined;
}

/**
 * Vault simulado: AppRole con tokens de `vida` segundos y el plugin `firmante-eth`, que firma con la clave del
 * oráculo. `alterar` cambia la respuesta de firma para simular un Vault comprometido.
 */
function vaultSimulado(
  opciones: {
    vida?: number;
    alterar?: (datos: Record<string, unknown>) => Promise<string> | string;
    revocados?: Set<string>;
  } = {},
) {
  const peticiones: Peticion[] = [];
  let emitidos = 0;
  const responder = (codigo: number, cuerpo: unknown) =>
    new Response(cuerpo === undefined ? "" : JSON.stringify(cuerpo), { status: codigo });
  const fetchSimulado = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const ruta = String(url).replace("http://vault:8200/v1/", "");
    const token = new Headers(init?.headers).get("x-vault-token");
    const cuerpo = init?.body ? JSON.parse(String(init.body)) : undefined;
    peticiones.push({ metodo: init?.method ?? "GET", ruta, token, cuerpo });

    if (ruta === "sys/health") return responder(503, { sealed: true });
    if (ruta === "auth/approle/login") {
      if (cuerpo.secret_id !== "secreto") return responder(400, { errors: ["invalid role or secret ID"] });
      emitidos += 1;
      return responder(200, {
        auth: { client_token: `token-${emitidos}`, lease_duration: opciones.vida ?? 3600 },
      });
    }
    if (!token || opciones.revocados?.has(token)) return responder(403, { errors: ["permission denied"] });
    if (ruta === "oraculo-eth/claves/oraculo")
      return responder(200, { data: { direccion: ORACULO.address } });
    if (ruta === "oraculo-eth/claves/oraculo/firmar") {
      if (cuerpo.destino !== EAS) return responder(400, { errors: ["el destino no está en la lista"] });
      const firmada = opciones.alterar
        ? await opciones.alterar(cuerpo)
        : await ORACULO.signTransaction({
            type: "legacy",
            chainId: cuerpo.chain_id,
            nonce: cuerpo.nonce,
            gas: BigInt(cuerpo.gas),
            gasPrice: BigInt(cuerpo.gas_price),
            to: cuerpo.destino,
            data: cuerpo.data,
          });
      return responder(200, { data: { transaccion_firmada: firmada, direccion: ORACULO.address } });
    }
    return responder(404, { errors: [] });
  });
  return { fetch: fetchSimulado as unknown as typeof fetch, peticiones };
}

const appRole = { roleId: "rol", secretId: "secreto" };
const tx = {
  type: "legacy",
  chainId: CHAIN_ID,
  nonce: 3,
  gas: 90_000n,
  gasPrice: 7n,
  to: EAS,
  data: "0xabcd",
} as const;

async function cuenta(simulado: ReturnType<typeof vaultSimulado>, ahora?: () => number) {
  const cliente = new ClienteVault({
    url: "http://vault:8200",
    autenticacion: appRole,
    fetch: simulado.fetch,
    ...(ahora ? { ahora } : {}),
  });
  return crearCuentaVault({ cliente, montaje: "oraculo-eth", clave: "oraculo", chainId: CHAIN_ID });
}

describe("cuenta del oráculo en Vault", () => {
  it("tiene la dirección de la clave en Vault y firma igual que la clave local", async () => {
    const simulado = vaultSimulado();
    const vault = await cuenta(simulado);
    expect(vault.address).toBe(ORACULO.address);
    expect(await vault.signTransaction(tx)).toBe(await ORACULO.signTransaction(tx));

    // Lo que recibe el plugin: números en decimal y ninguna clave.
    const firma = simulado.peticiones.find((p) => p.ruta.endsWith("/firmar"));
    expect(firma?.cuerpo).toEqual({
      chain_id: CHAIN_ID,
      nonce: 3,
      gas: "90000",
      gas_price: "7",
      destino: EAS,
      data: "0xabcd",
    });
    expect(firma?.token).toBe("token-1");
  });

  it("sirve a un WalletClient de viem como cualquier cuenta local", async () => {
    const vault = await cuenta(vaultSimulado());
    const cadena = defineChain({
      id: CHAIN_ID,
      name: "anvil",
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: { default: { http: ["http://anvil"] } },
    });
    const billetera = createWalletClient({
      chain: cadena,
      // viem solo consulta la cadena antes de firmar.
      transport: custom({ request: async () => toHex(CHAIN_ID) }),
      account: vault,
    });
    const firmada = await billetera.signTransaction({ ...tx, account: vault, chain: cadena });
    expect(parseTransaction(firmada)).toMatchObject({ nonce: 3, to: EAS, chainId: CHAIN_ID });
  });

  it("rechaza lo que el plugin no firma antes de llamar a Vault", async () => {
    const simulado = vaultSimulado();
    const vault = await cuenta(simulado);
    const casos = [
      { ...tx, type: "eip1559", gasPrice: undefined, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n },
      { ...tx, chainId: 1 },
      { ...tx, value: 1n },
      { ...tx, to: undefined },
      { ...tx, nonce: undefined },
    ];
    for (const caso of casos) {
      await expect(vault.signTransaction(caso as never)).rejects.toThrow(FirmaVaultInvalida);
    }
    await expect(vault.signMessage({ message: "hola" })).rejects.toThrow(/solo firma transacciones/);
    await expect(
      vault.signTypedData({ types: {}, primaryType: "EIP712Domain", domain: {}, message: {} } as never),
    ).rejects.toThrow(/solo firma transacciones/);
    expect(simulado.peticiones.filter((p) => p.ruta.endsWith("/firmar"))).toHaveLength(0);
  });

  it("detecta una transacción alterada o firmada con otra cuenta", async () => {
    const otraNonce = await cuenta(
      vaultSimulado({ alterar: (d) => ORACULO.signTransaction({ ...tx, nonce: Number(d.nonce) + 1 }) }),
    );
    await expect(otraNonce.signTransaction(tx)).rejects.toThrow(/distinta de la pedida/);

    const otraCadena = await cuenta(
      vaultSimulado({ alterar: () => ORACULO.signTransaction({ ...tx, chainId: 1 }) }),
    );
    await expect(otraCadena.signTransaction(tx)).rejects.toThrow(/distinta de la pedida/);

    const otroFirmante = await cuenta(vaultSimulado({ alterar: () => OTRA.signTransaction(tx) }));
    await expect(otroFirmante.signTransaction(tx)).rejects.toThrow(
      new RegExp(`Vault firmó con ${OTRA.address}`),
    );

    const sinFirma = await cuenta(
      vaultSimulado({ alterar: () => serializeTransaction(tx) as TransactionSerializedLegacy }),
    );
    await expect(sinFirma.signTransaction(tx)).rejects.toThrow();
  });

  it("propaga el rechazo del plugin con su mensaje", async () => {
    const vault = await cuenta(vaultSimulado());
    const error = await vault.signTransaction({ ...tx, to: OTRA.address }).catch((e) => e);
    expect(error).toBeInstanceOf(ErrorVault);
    expect(error).toMatchObject({ codigo: 400, ruta: "oraculo-eth/claves/oraculo/firmar" });
    expect(error.message).toMatch(/el destino no está en la lista/);
  });

  it("no arranca si Vault no tiene la clave", async () => {
    const simulado = vaultSimulado();
    const cliente = new ClienteVault({
      url: "http://vault:8200",
      autenticacion: appRole,
      fetch: simulado.fetch,
    });
    await expect(
      crearCuentaVault({ cliente, montaje: "oraculo-eth", clave: "otra", chainId: CHAIN_ID }),
    ).rejects.toThrow(/Vault respondió 404 en oraculo-eth\/claves\/otra/);
  });
});

describe("ClienteVault", () => {
  it("reutiliza el token de AppRole, inicia sesión una sola vez con peticiones simultáneas y renueva al 80 % de su vida", async () => {
    let reloj = 1_000_000;
    const simulado = vaultSimulado({ vida: 100 });
    const vault = await cuenta(simulado, () => reloj);
    await Promise.all([vault.signTransaction(tx), vault.signTransaction(tx), vault.signTransaction(tx)]);
    const logins = () => simulado.peticiones.filter((p) => p.ruta === "auth/approle/login").length;
    expect(logins()).toBe(1);

    reloj += 79_000;
    await vault.signTransaction(tx);
    expect(logins()).toBe(1);
    reloj += 2_000;
    await vault.signTransaction(tx);
    expect(logins()).toBe(2);
    expect(simulado.peticiones.at(-1)?.token).toBe("token-2");
  });

  it("vuelve a iniciar sesión una vez si Vault revocó el token", async () => {
    const revocados = new Set<string>();
    const simulado = vaultSimulado({ revocados });
    const vault = await cuenta(simulado);
    revocados.add("token-1");
    await vault.signTransaction(tx);
    expect(simulado.peticiones.at(-1)?.token).toBe("token-2");

    // Con un token fijo no hay a qué volver: el 403 llega al oráculo.
    const fijo = new ClienteVault({
      url: "http://vault:8200",
      autenticacion: { token: "token-1" },
      fetch: simulado.fetch,
    });
    await expect(fijo.leer("oraculo-eth/claves/oraculo")).rejects.toMatchObject({ codigo: 403 });
  });

  it("informa un secret_id inválido sin repetirlo, reintenta el inicio de sesión después y comprueba la salud", async () => {
    const simulado = vaultSimulado();
    const cliente = new ClienteVault({
      url: "http://vault:8200",
      autenticacion: { roleId: "rol", secretId: "malo" },
      fetch: simulado.fetch,
    });
    const error = (await cliente.leer("oraculo-eth/claves/oraculo").catch((e) => e)) as Error;
    expect(error.message).toBe("Vault respondió 400 en auth/approle/login: invalid role or secret ID");
    await expect(cliente.leer("oraculo-eth/claves/oraculo")).rejects.toThrow(ErrorVault);
    expect(simulado.peticiones.filter((p) => p.ruta === "auth/approle/login")).toHaveLength(2);

    await expect(cliente.salud()).rejects.toThrow("Vault respondió 503 en sys/health: no está activo");
    const sano = new ClienteVault({
      url: "http://vault:8200",
      autenticacion: { token: "t" },
      fetch: (async () => new Response("{}", { status: 200 })) as typeof fetch,
    });
    await expect(sano.salud()).resolves.toBeUndefined();
  });

  it("acepta una escritura sin cuerpo y rechaza una respuesta que no es JSON", async () => {
    const vacia = new ClienteVault({
      url: "http://vault:8200",
      autenticacion: { token: "t" },
      fetch: (async () => new Response(null, { status: 204 })) as typeof fetch,
    });
    await expect(vacia.escribir("oraculo-eth/config", { chain_id: 1 })).resolves.toBeUndefined();

    const cliente = new ClienteVault({
      url: "http://vault:8200",
      autenticacion: { token: "t" },
      fetch: (async () => new Response("<html>", { status: 200 })) as typeof fetch,
    });
    await expect(cliente.escribir("x", {})).rejects.toThrow("Vault respondió 200 en x");
  });
});
