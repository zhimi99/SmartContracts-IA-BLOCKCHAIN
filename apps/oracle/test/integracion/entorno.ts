/**
 * Entorno de las pruebas de integración: anvil con los contratos desplegados por `DeployGobernanza.s.sol`,
 * una base de PostgreSQL propia y la base 15 de Redis.
 *
 * Requiere `anvil` y `forge` en el PATH, PostgreSQL con permiso CREATEDB y Redis. Variables opcionales:
 *   ORACULO_PRUEBAS_PG     URL de PostgreSQL (por defecto, la de infra/docker-compose.yml)
 *   ORACULO_PRUEBAS_REDIS  URL de Redis (por defecto, redis://localhost:6379/15)
 *   FORGE_FLAGS            opciones extra para forge, por ejemplo "--use ~/.solc/solc-0.8.29" sin red
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { Redis } from "ioredis";
import pg from "pg";
import { toHex } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import type { TestProject } from "vitest/node";

/** Mnemónico público de anvil: cuentas de prueba sin valor. */
const MNEMONICO = "test test test test test test test test test test test junk";
export const cuentaAnvil = (indice: number) => mnemonicToAccount(MNEMONICO, { addressIndex: indice });
export const claveAnvil = (indice: number) => {
  const clave = cuentaAnvil(indice).getHdKey().privateKey;
  if (!clave) throw new Error("Cuenta de anvil sin clave privada");
  return toHex(clave);
};

export interface Entorno {
  rpcUrl: string;
  chainId: number;
  eas: `0x${string}`;
  esquemaDocumento: `0x${string}`;
  leaseManager: `0x${string}`;
  databaseUrl: string;
  redisUrl: string;
}

declare module "vitest" {
  export interface ProvidedContext {
    entorno: Entorno;
  }
}

const PUERTO_ANVIL = 8565;
const CONTRATOS = new URL("../../../../packages/contracts/", import.meta.url).pathname;
let anvil: ChildProcess | undefined;

export default async function preparar(project: TestProject) {
  const rpcUrl = `http://127.0.0.1:${PUERTO_ANVIL}`;
  anvil = spawn("anvil", ["--port", String(PUERTO_ANVIL), "--silent"], { stdio: "ignore" });
  await esperarRpc(rpcUrl);

  execFileSync(
    "forge",
    [
      "script",
      "script/DeployGobernanza.s.sol",
      "--rpc-url",
      rpcUrl,
      "--broadcast",
      "--private-key",
      claveAnvil(0),
      ...(process.env.FORGE_FLAGS?.split(" ").filter(Boolean) ?? []),
    ],
    {
      cwd: CONTRATOS,
      stdio: "ignore",
      env: {
        ...process.env,
        BEMANI_ADMIN: cuentaAnvil(2).address,
        ORACLE_ADDRESS: cuentaAnvil(1).address,
        // Las pruebas recorren el módulo de pagos (ADR 0030); el registro sin pagos se prueba en Foundry.
        PAGOS_HABILITADOS: "true",
      },
    },
  );
  const despliegue = JSON.parse(readFileSync(`${CONTRATOS}deployments/31337.json`, "utf8"));

  const base =
    process.env.ORACULO_PRUEBAS_PG ?? "postgresql://gobernanza:gobernanza@localhost:5432/gobernanza";
  const databaseUrl = await baseDePruebas(base, "oraculo_pruebas");
  const redisUrl = process.env.ORACULO_PRUEBAS_REDIS ?? "redis://localhost:6379/15";
  const redis = new Redis(redisUrl);
  await redis.flushdb();
  redis.disconnect();

  project.provide("entorno", {
    rpcUrl,
    chainId: 31337,
    eas: despliegue.eas,
    esquemaDocumento: despliegue.documentSchema,
    leaseManager: despliegue.leaseManager,
    databaseUrl,
    redisUrl,
  });

  return () => {
    anvil?.kill();
  };
}

async function esperarRpc(url: string): Promise<void> {
  for (let intento = 0; intento < 100; intento++) {
    try {
      const respuesta = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
      });
      if (respuesta.ok) return;
    } catch {
      // anvil todavía no escucha
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`anvil no respondió en ${url}`);
}

/** Recrea una base vacía para que cada corrida parta de cero sin tocar la base de desarrollo. */
async function baseDePruebas(urlBase: string, nombre: string): Promise<string> {
  const cliente = new pg.Client({ connectionString: urlBase });
  await cliente.connect();
  await cliente.query(`DROP DATABASE IF EXISTS ${nombre} WITH (FORCE)`);
  await cliente.query(`CREATE DATABASE ${nombre}`);
  await cliente.end();
  const url = new URL(urlBase);
  url.pathname = `/${nombre}`;
  url.search = "";
  return url.toString();
}
