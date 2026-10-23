import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Instruccion, OperacionArriendo, OperacionPendiente } from "../../src/domain/arriendo.js";
import { OperacionEnCurso } from "../../src/domain/errores.js";
import { aplicarMigraciones } from "../../src/infrastructure/persistencia/migraciones.js";
import { RepositorioOperacionesPg } from "../../src/infrastructure/persistencia/repositorio-operaciones-pg.js";
import { entorno, hexAleatorio } from "./apoyo.js";

describe("RepositorioOperacionesPg", () => {
  let pool: pg.Pool;
  let repositorio: RepositorioOperacionesPg;

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: entorno().databaseUrl });
    await aplicarMigraciones(pool);
    repositorio = new RepositorioOperacionesPg(pool);
  });

  afterAll(() => pool.end());

  const EN = new Date("2027-02-01T12:00:00Z");
  const crear: Instruccion = {
    operacion: "CREAR",
    terminos: {
      arrendador: "0x1111111111111111111111111111111111111111",
      arrendatario: "0x2222222222222222222222222222222222222222",
      canon: "340282366920938463463374607431768211455",
      deposito: "90000",
      inicio: 1801440000,
      fin: 1832976000,
      periodos: 2,
      diasGracia: 5,
      multaBps: 500,
      versionPolitica: 3,
    },
    atestaciones: [hexAleatorio(), hexAleatorio()],
    calendario: [1801785600, 1804204800],
  };
  const pendiente = (contratoId: string, instruccion: Instruccion = crear): OperacionPendiente => ({
    estado: "PENDIENTE",
    operacionId: randomUUID(),
    contratoId,
    instruccion,
    txHash: hexAleatorio(),
    transaccionFirmada: "0xf86c0185",
    creadaEn: EN,
    actualizadaEn: EN,
  });

  it("guarda y recupera cada estado, registra el arriendo y deja la historia en la bitácora", async () => {
    const contratoId = randomUUID();
    const p = pendiente(contratoId);
    await repositorio.guardar(p);
    expect(await repositorio.buscar(p.operacionId)).toEqual(p);
    expect(await repositorio.buscarEnVuelo(contratoId)).toBe(p.operacionId);
    expect(await repositorio.buscarArriendo(contratoId)).toBeNull();

    const { transaccionFirmada: _, ...base } = p;
    const confirmada: OperacionArriendo = {
      ...base,
      estado: "CONFIRMADA",
      leaseId: "7",
      bloque: 42,
      efecto: {},
      arriendo: { estado: "VALIDADO", periodosPagados: 0, deuda: "0" },
      actualizadaEn: new Date("2027-02-01T12:00:05Z"),
    };
    await repositorio.guardar(confirmada);
    expect(await repositorio.buscar(p.operacionId)).toEqual(confirmada);
    expect(await repositorio.buscarEnVuelo(contratoId)).toBeNull();
    expect(await repositorio.buscarArriendo(contratoId)).toEqual({
      contratoId,
      leaseId: "7",
      calendario: [1801785600, 1804204800],
    });

    const { rows } = await pool.query(
      "SELECT estado, lease_id FROM oraculo.bitacora_operacion WHERE operacion_id = $1 ORDER BY id",
      [p.operacionId],
    );
    expect(rows).toEqual([
      { estado: "PENDIENTE", lease_id: null },
      { estado: "CONFIRMADA", lease_id: "7" },
    ]);
  });

  it("guarda la autorización, el vencimiento usado y los rechazos", async () => {
    const contratoId = randomUUID();
    const pago: Instruccion = { operacion: "REGISTRAR_PAGO", periodo: 0, pagadoEn: 1801872000 };
    const autorizada: OperacionPendiente = {
      ...pendiente(contratoId, pago),
      leaseId: "7",
      venceEn: 1801785600,
      autorizacion: {
        administrador: "0x0CA71Ef2e85042Bd3e83a0C64EFA4496ee927aA0",
        motivoHash: hexAleatorio(),
      },
    };
    await repositorio.guardar(autorizada);
    expect(await repositorio.buscar(autorizada.operacionId)).toEqual(autorizada);

    const { transaccionFirmada: _, ...base } = autorizada;
    const rechazada: OperacionArriendo = {
      ...base,
      estado: "RECHAZADA",
      motivo: "TRANSACCION_REVERTIDA",
      detalle: "InvalidStatus(7, 1)",
    };
    await repositorio.guardar(rechazada);
    expect(await repositorio.buscar(autorizada.operacionId)).toEqual(rechazada);
    const { rows } = await pool.query(
      "SELECT actor FROM oraculo.bitacora_operacion WHERE operacion_id = $1",
      [autorizada.operacionId],
    );
    expect(rows.map((r) => r.actor)).toEqual([
      autorizada.autorizacion?.administrador,
      autorizada.autorizacion?.administrador,
    ]);
  });

  it("no admite dos transacciones en vuelo para el mismo contrato", async () => {
    const contratoId = randomUUID();
    const primera = pendiente(contratoId);
    await repositorio.guardar(primera);

    const segunda = pendiente(contratoId, { operacion: "FIRMAR", firma: "0x12" });
    await expect(repositorio.guardar({ ...segunda, leaseId: "7" })).rejects.toThrow(
      new OperacionEnCurso(contratoId, primera.operacionId),
    );
    expect(await repositorio.buscar(segunda.operacionId)).toBeNull();
  });

  it("la base rechaza una operación confirmada sin estado del arriendo", async () => {
    await expect(
      pool.query(
        `INSERT INTO oraculo.operacion (operacion_id, contrato_id, operacion, instruccion, lease_id, estado, tx_hash,
           bloque, creada_en, actualizada_en)
         VALUES ($1, $2, 'ACTIVAR', '{"operacion": "ACTIVAR"}', 7, 'CONFIRMADA', $3, 1, now(), now())`,
        [randomUUID(), randomUUID(), hexAleatorio()],
      ),
    ).rejects.toThrow(/operacion_confirmada/);
  });
});
