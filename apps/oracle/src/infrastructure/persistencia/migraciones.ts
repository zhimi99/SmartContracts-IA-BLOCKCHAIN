import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Pool } from "pg";

export const DIRECTORIO_MIGRACIONES = new URL("../../../migraciones/", import.meta.url).pathname;

/**
 * Aplica en orden los archivos `NNN_*.sql` pendientes, cada uno en su transacción. Un candado consultivo
 * evita que dos réplicas migren a la vez.
 */
export async function aplicarMigraciones(pool: Pool, directorio = DIRECTORIO_MIGRACIONES): Promise<string[]> {
  const cliente = await pool.connect();
  const aplicadas: string[] = [];
  try {
    await cliente.query("SELECT pg_advisory_lock(hashtext('oraculo.migraciones'))");
    await cliente.query("CREATE SCHEMA IF NOT EXISTS oraculo");
    await cliente.query(
      "CREATE TABLE IF NOT EXISTS oraculo.migracion (nombre text PRIMARY KEY, aplicada_en timestamptz NOT NULL DEFAULT now())",
    );
    const { rows } = await cliente.query<{ nombre: string }>("SELECT nombre FROM oraculo.migracion");
    const hechas = new Set(rows.map((r) => r.nombre));

    for (const archivo of (await readdir(directorio)).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort()) {
      if (hechas.has(archivo)) continue;
      await cliente.query("BEGIN");
      try {
        await cliente.query(await readFile(join(directorio, archivo), "utf8"));
        await cliente.query("INSERT INTO oraculo.migracion (nombre) VALUES ($1)", [archivo]);
        await cliente.query("COMMIT");
        aplicadas.push(archivo);
      } catch (error) {
        await cliente.query("ROLLBACK");
        throw error;
      }
    }
    return aplicadas;
  } finally {
    await cliente.query("SELECT pg_advisory_unlock(hashtext('oraculo.migraciones'))").catch(() => undefined);
    cliente.release();
  }
}
