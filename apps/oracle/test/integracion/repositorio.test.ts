import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Atestacion } from "../../src/domain/modelos.js";
import { aplicarMigraciones } from "../../src/infrastructure/persistencia/migraciones.js";
import { RepositorioAtestacionesPg } from "../../src/infrastructure/persistencia/repositorio-pg.js";
import { entorno, hexAleatorio } from "./apoyo.js";

describe("RepositorioAtestacionesPg", () => {
  let pool: pg.Pool;
  let repositorio: RepositorioAtestacionesPg;

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: entorno().databaseUrl });
    await aplicarMigraciones(pool);
    repositorio = new RepositorioAtestacionesPg(pool);
  });

  afterAll(() => pool.end());

  const pendiente = (): Atestacion => ({
    estado: "PENDIENTE",
    documentoId: randomUUID(),
    docHash: hexAleatorio(),
    receptor: "0xcD41Fa35751333f0EF7752DBB70951DD117c513A",
    txHash: hexAleatorio(),
    transaccionFirmada: "0xf86c0185",
    creadaEn: new Date("2027-01-15T12:00:00Z"),
    actualizadaEn: new Date("2027-01-15T12:00:00Z"),
  });

  it("las migraciones son idempotentes", async () => {
    expect(await aplicarMigraciones(pool)).toEqual([]);
  });

  it("guarda y recupera cada estado, y deja la historia en la bitácora", async () => {
    const p = pendiente();
    if (p.estado !== "PENDIENTE") throw new Error();
    await repositorio.guardar(p);
    expect(await repositorio.buscar(p.documentoId)).toEqual(p);

    const { transaccionFirmada: _, ...base } = p;
    const confirmada: Atestacion = {
      ...base,
      estado: "CONFIRMADA",
      easUid: hexAleatorio(),
      bloque: 42,
      actualizadaEn: new Date("2027-01-15T12:00:05Z"),
    };
    await repositorio.guardar(confirmada);
    expect(await repositorio.buscar(p.documentoId)).toEqual(confirmada);

    const { rows } = await pool.query(
      "SELECT estado, eas_uid FROM oraculo.bitacora WHERE documento_id = $1 ORDER BY id",
      [p.documentoId],
    );
    expect(rows).toEqual([
      { estado: "PENDIENTE", eas_uid: null },
      { estado: "CONFIRMADA", eas_uid: confirmada.easUid },
    ]);
  });

  it("guarda rechazos con y sin transacción", async () => {
    const sinTx: Atestacion = {
      estado: "RECHAZADA",
      documentoId: randomUUID(),
      docHash: hexAleatorio(),
      receptor: "0xcD41Fa35751333f0EF7752DBB70951DD117c513A",
      motivo: "FIRMANTE_NO_AUTORIZADO",
      detalle: "firmante desconocido",
      creadaEn: new Date(),
      actualizadaEn: new Date(),
    };
    const conTx: Atestacion = {
      ...sinTx,
      documentoId: randomUUID(),
      motivo: "TRANSACCION_REVERTIDA",
      txHash: hexAleatorio(),
    };
    await repositorio.guardar(sinTx);
    await repositorio.guardar(conTx);
    expect(await repositorio.buscar(sinTx.documentoId)).toEqual(sinTx);
    expect(await repositorio.buscar(conTx.documentoId)).toEqual(conTx);
    expect(await repositorio.buscar(randomUUID())).toBeNull();
  });

  it("la base rechaza filas incoherentes", async () => {
    await expect(
      pool.query(
        `INSERT INTO oraculo.atestacion (documento_id, doc_hash, receptor, estado, creada_en, actualizada_en)
         VALUES ($1, $2, $3, 'CONFIRMADA', now(), now())`,
        [randomUUID(), hexAleatorio(), "0xcD41Fa35751333f0EF7752DBB70951DD117c513A"],
      ),
    ).rejects.toThrow(/atestacion_confirmada/);
  });
});
