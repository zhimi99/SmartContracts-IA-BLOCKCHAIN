/**
 * Oráculo con la clave en Vault (ADR 0021): políticas de privilegio mínimo y atestación de punta a punta con
 * transacciones firmadas por el plugin firmante-eth.
 *
 * Solo corre con ORACULO_PRUEBAS_VAULT_ADDR: un Vault preparado con infra/vault/vault.sh (inicializar, configurar y
 * clave con ORACULO_CLAVE_PRIVADA_IMPORTAR = cuenta 1 de anvil). Las credenciales se leen de
 * ORACULO_PRUEBAS_VAULT_SECRETOS (por defecto infra/vault/.secretos).
 */
import { readFileSync } from "node:fs";
import { type Job, Queue } from "bullmq";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AutenticacionVault, Configuracion } from "../../src/config.js";
import { crearOraculo, type Oraculo } from "../../src/contenedor.js";
import {
  COLA_ATESTACIONES,
  COLA_RESULTADOS,
  TRABAJO_ATESTAR,
} from "../../src/infrastructure/cola/mensajes.js";
import { ClienteVault, ErrorVault } from "../../src/infrastructure/firma/cliente-vault.js";
import { crearCuentaVault } from "../../src/infrastructure/firma/cuenta-vault.js";
import { ABI_EAS } from "../../src/infrastructure/ledger/abi-eas.js";
import { clientePublico, configuracion, entorno, ORACULO, SIN_ROL, solicitudFirmada } from "./apoyo.js";
import { claveAnvil } from "./entorno.js";

const URL_VAULT = process.env.ORACULO_PRUEBAS_VAULT_ADDR?.replace(/\/+$/, "");
const SECRETOS =
  process.env.ORACULO_PRUEBAS_VAULT_SECRETOS ??
  new URL("../../../../infra/vault/.secretos/", import.meta.url).pathname;
const MONTAJE = "oraculo-eth";
const CLAVE = `${MONTAJE}/claves/oraculo`;

const secreto = (archivo: string) => readFileSync(`${SECRETOS}/${archivo}`, "utf8").trim();

/** Petición directa a Vault, para las operaciones que ClienteVault no expone (listar, borrar, crear tokens). */
async function vault(metodo: string, ruta: string, token: string, datos?: object): Promise<Response> {
  return fetch(`${URL_VAULT}/v1/${ruta}`, {
    method: metodo,
    headers: { "x-vault-token": token, "content-type": "application/json" },
    ...(datos ? { body: JSON.stringify(datos) } : {}),
  });
}

describe.skipIf(!URL_VAULT)("oráculo con la clave en Vault", () => {
  const url = URL_VAULT ?? "";
  let appRole: AutenticacionVault;
  let tokenAdmin: string;
  let oraculoVault: ClienteVault;
  let admin: ClienteVault;

  const configuracionVault = (cambios: Partial<Configuracion> = {}) =>
    configuracion({
      firma: { tipo: "vault", url, montaje: MONTAJE, clave: "oraculo", autenticacion: appRole },
      direccionOraculo: ORACULO.address,
      ...cambios,
    });

  beforeAll(async () => {
    const raiz = JSON.parse(secreto("inicio.json")).root_token as string;
    appRole = { roleId: secreto("oraculo.role_id"), secretId: secreto("oraculo.secret_id") };

    // El operador trabaja con un token de la política admin-oraculo, no con el raíz.
    const creado = await vault("POST", "auth/token/create", raiz, {
      policies: ["admin-oraculo"],
      no_default_policy: true,
      ttl: "15m",
    });
    tokenAdmin = ((await creado.json()) as { auth: { client_token: string } }).auth.client_token;
    admin = new ClienteVault({ url, autenticacion: { token: tokenAdmin } });
    oraculoVault = new ClienteVault({ url, autenticacion: appRole });

    const { chainId, eas, leaseManager } = entorno();
    await admin.escribir(`${MONTAJE}/config`, {
      chain_id: chainId,
      destinos: `${eas},${leaseManager}`,
      gas_maximo: 5_000_000,
    });
    const existente = await admin.leer<{ direccion: string }>(CLAVE).catch(() => undefined);
    if (!existente) await admin.escribir(CLAVE, { clave_privada: claveAnvil(1) });
    else if (existente.direccion.toLowerCase() !== ORACULO.address.toLowerCase()) {
      throw new Error(`${CLAVE} es ${existente.direccion}: importe la cuenta 1 de anvil con vault.sh clave`);
    }
  });

  it("la clave de Vault es la cuenta con rol ORACLE y nunca se devuelve", async () => {
    const leida = await oraculoVault.leer<Record<string, unknown>>(CLAVE);
    expect(String(leida.direccion).toLowerCase()).toBe(ORACULO.address.toLowerCase());
    expect(leida).not.toHaveProperty("clave_privada");
  });

  it("el oráculo solo puede leer su dirección y firmar", async () => {
    const denegado = (promesa: Promise<unknown>) => expect(promesa).rejects.toMatchObject({ codigo: 403 });
    await denegado(oraculoVault.escribir(`${MONTAJE}/config`, { chain_id: 1 }));
    await denegado(oraculoVault.leer(`${MONTAJE}/config`));
    await denegado(oraculoVault.escribir(`${MONTAJE}/claves/otra`, {}));
    await denegado(oraculoVault.escribir(CLAVE, { clave_privada: claveAnvil(4) }));
    await denegado(oraculoVault.escribir(`${MONTAJE}/claves/otra/firmar`, {}));
    await denegado(oraculoVault.leer("sys/mounts"));
    await denegado(oraculoVault.leer("auth/token/lookup-self"));
  });

  it("el operador configura y crea claves, pero no firma, no reemplaza ni borra", async () => {
    const firmar = await vault("POST", `${CLAVE}/firmar`, tokenAdmin, {});
    expect(firmar.status).toBe(403);
    expect((await vault("POST", CLAVE, tokenAdmin, { clave_privada: claveAnvil(4) })).status).toBe(403);
    expect((await vault("DELETE", CLAVE, tokenAdmin)).status).toBe(403);
    expect((await vault("LIST", `${MONTAJE}/claves`, tokenAdmin)).status).toBe(200);
    expect(await oraculoVault.leer<{ direccion: string }>(CLAVE)).toMatchObject({
      direccion: ORACULO.address.toLowerCase(),
    });
  });

  it("con un token válido, el plugin no firma hacia un contrato fuera de la lista ni otra cadena", async () => {
    const cuenta = await crearCuentaVault({
      cliente: oraculoVault,
      montaje: MONTAJE,
      clave: "oraculo",
      chainId: 31337,
    });
    const tx = { type: "legacy", chainId: 31337, nonce: 0, gas: 50_000n, gasPrice: 1n, data: "0x" } as const;
    const error = await cuenta.signTransaction({ ...tx, to: SIN_ROL.address }).catch((e) => e);
    expect(error).toBeInstanceOf(ErrorVault);
    expect(error.message).toMatch(/no está en la lista de destinos permitidos/);

    const otraCadena = (await oraculoVault
      .escribir(`${CLAVE}/firmar`, {
        chain_id: 1,
        nonce: 0,
        gas: 50_000,
        gas_price: "1",
        destino: entorno().eas,
      })
      .catch((e) => e)) as Error;
    expect(otraCadena.message).toMatch(/chain_id 1 no es el configurado/);
  });

  it("no arranca si ORACULO_DIRECCION no es la cuenta de Vault", async () => {
    await expect(crearOraculo(configuracionVault({ direccionOraculo: SIN_ROL.address }))).rejects.toThrow(
      /no ORACULO_DIRECCION/,
    );
  });

  describe("de punta a punta", () => {
    let oraculo: Oraculo;
    let redis: Redis;
    let entrada: Queue;
    let salida: Queue;

    beforeAll(async () => {
      oraculo = await crearOraculo(configuracionVault());
      await oraculo.iniciar();
      redis = new Redis(entorno().redisUrl, { maxRetriesPerRequest: null });
      entrada = new Queue(COLA_ATESTACIONES, { connection: redis });
      salida = new Queue(COLA_RESULTADOS, { connection: redis });
    });

    afterAll(async () => {
      await oraculo?.detener();
      await entrada?.close();
      await salida?.close();
      redis?.disconnect();
    });

    async function esperarResultado(jobId: string): Promise<Job> {
      for (let i = 0; i < 150; i++) {
        const trabajo = await salida.getJob(jobId);
        if (trabajo) return trabajo;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(`No llegó el resultado ${jobId}`);
    }

    it("atesta en EAS con una transacción firmada por Vault y reporta Vault en /salud", async () => {
      expect(oraculo.cuenta).toBe(ORACULO.address);
      const solicitud = await solicitudFirmada();
      await entrada.add(TRABAJO_ATESTAR, solicitud, { attempts: 3 });

      const resultado = await esperarResultado(`${solicitud.documentoId}.ATESTADO`);
      expect(resultado.data).toMatchObject({ documentoId: solicitud.documentoId, estado: "ATESTADO" });
      const [evento] = await clientePublico().getContractEvents({
        address: entorno().eas,
        abi: ABI_EAS,
        eventName: "Attested",
        args: { recipient: solicitud.receptor },
        fromBlock: 0n,
      });
      expect(evento?.args).toMatchObject({ attester: ORACULO.address, uid: resultado.data.easUid });

      const salud = await fetch(`http://127.0.0.1:${configuracionVault().puerto}/salud`);
      expect(salud.status).toBe(200);
      await resultado.remove();
    });
  });
});
