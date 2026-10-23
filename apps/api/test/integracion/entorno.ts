import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Redis } from "ioredis";
import pg from "pg";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
    redisUrl: string;
  }
}

/**
 * Entorno de las pruebas de integración: una base de datos nueva con las migraciones aplicadas y una base de
 * Redis vacía. `DATABASE_URL_PRUEBAS` apunta a un servidor con un rol que puede crear bases (CREATEDB) y
 * `REDIS_URL_PRUEBAS` a una base de Redis que se puede vaciar.
 */
export default async function preparar(proyecto: TestProject) {
  const servidor = new URL(
    process.env.DATABASE_URL_PRUEBAS ?? "postgresql://gobernanza:gobernanza@localhost:5432/postgres",
  );
  const nombre = `gobernanza_api_prueba_${randomBytes(4).toString("hex")}`;
  await sql(servidor, `CREATE DATABASE ${nombre}`);
  const databaseUrl = new URL(servidor);
  databaseUrl.pathname = `/${nombre}`;
  execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], {
    cwd: fileURLToPath(new URL("../..", import.meta.url)),
    env: { ...process.env, DATABASE_URL: databaseUrl.toString() },
    stdio: "pipe",
  });

  const redisUrl = process.env.REDIS_URL_PRUEBAS ?? "redis://localhost:6379/15";
  const redis = new Redis(redisUrl);
  await redis.flushdb();
  redis.disconnect();

  proyecto.provide("databaseUrl", databaseUrl.toString());
  proyecto.provide("redisUrl", redisUrl);
  return async () => {
    await sql(servidor, `DROP DATABASE IF EXISTS ${nombre} WITH (FORCE)`);
  };
}

async function sql(servidor: URL, consulta: string): Promise<void> {
  const cliente = new pg.Client({ connectionString: servidor.toString() });
  await cliente.connect();
  try {
    await cliente.query(consulta);
  } finally {
    await cliente.end();
  }
}
