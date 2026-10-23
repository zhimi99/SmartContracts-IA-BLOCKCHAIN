import { DatabaseError, type Pool } from "pg";
import type {
  Arriendo,
  ArriendoOnChain,
  EfectoOperacion,
  Instruccion,
  MotivoRechazoOperacion,
  OperacionArriendo,
  TipoOperacion,
} from "../../domain/arriendo.js";
import { OperacionEnCurso } from "../../domain/errores.js";
import type { Direccion, Hex } from "../../domain/modelos.js";
import type { RepositorioOperaciones } from "../../domain/puertos.js";

interface Fila {
  operacion_id: string;
  contrato_id: string;
  operacion: TipoOperacion;
  instruccion: Instruccion;
  lease_id: string | null;
  vence_en: string | null;
  estado: OperacionArriendo["estado"];
  autorizador: Direccion | null;
  decision_motivo_hash: Hex | null;
  tx_hash: Hex | null;
  transaccion_firmada: Hex | null;
  bloque: string | null;
  efecto: EfectoOperacion | null;
  arriendo: ArriendoOnChain | null;
  motivo: MotivoRechazoOperacion | null;
  detalle: string | null;
  creada_en: Date;
  actualizada_en: Date;
}

const COLUMNAS = [
  "operacion_id",
  "contrato_id",
  "operacion",
  "instruccion",
  "lease_id",
  "vence_en",
  "estado",
  "autorizador",
  "decision_motivo_hash",
  "tx_hash",
  "transaccion_firmada",
  "bloque",
  "efecto",
  "arriendo",
  "motivo",
  "detalle",
  "creada_en",
  "actualizada_en",
] as const satisfies readonly (keyof Fila)[];

// La identidad de la operación no cambia (el caso de uso rechaza otro contenido) y creada_en es la del primer registro.
const INMUTABLES: readonly string[] = [
  "operacion_id",
  "contrato_id",
  "operacion",
  "instruccion",
  "creada_en",
];
const UPSERT = `INSERT INTO oraculo.operacion (${COLUMNAS.join(", ")})
  VALUES (${COLUMNAS.map((_, i) => `$${i + 1}`).join(", ")})
  ON CONFLICT (operacion_id) DO UPDATE SET
  ${COLUMNAS.filter((c) => !INMUTABLES.includes(c))
    .map((c) => `${c} = EXCLUDED.${c}`)
    .join(", ")}`;

export class RepositorioOperacionesPg implements RepositorioOperaciones {
  constructor(private readonly pool: Pool) {}

  async buscar(operacionId: string): Promise<OperacionArriendo | null> {
    const { rows } = await this.pool.query<Fila>("SELECT * FROM oraculo.operacion WHERE operacion_id = $1", [
      operacionId,
    ]);
    return rows[0] ? aDominio(rows[0]) : null;
  }

  async buscarArriendo(contratoId: string): Promise<Arriendo | null> {
    const { rows } = await this.pool.query<{ lease_id: string; calendario: number[] }>(
      `SELECT lease_id, instruccion->'calendario' AS calendario FROM oraculo.operacion
       WHERE contrato_id = $1 AND operacion = 'CREAR' AND estado = 'CONFIRMADA'`,
      [contratoId],
    );
    const [fila] = rows;
    return fila ? { contratoId, leaseId: fila.lease_id, calendario: fila.calendario } : null;
  }

  async buscarEnVuelo(contratoId: string): Promise<string | null> {
    const { rows } = await this.pool.query<{ operacion_id: string }>(
      "SELECT operacion_id FROM oraculo.operacion WHERE contrato_id = $1 AND estado = 'PENDIENTE'",
      [contratoId],
    );
    return rows[0]?.operacion_id ?? null;
  }

  async guardar(o: OperacionArriendo): Promise<void> {
    const fila = aFila(o);
    const cliente = await this.pool.connect();
    try {
      await cliente.query("BEGIN");
      await cliente.query(
        UPSERT,
        COLUMNAS.map((c) =>
          c === "instruccion" || c === "efecto" || c === "arriendo" ? json(fila[c]) : fila[c],
        ),
      );
      await cliente.query(
        `INSERT INTO oraculo.bitacora_operacion
           (operacion_id, contrato_id, operacion, estado, lease_id, tx_hash, motivo, actor, registrado_en)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          o.operacionId,
          o.contratoId,
          fila.operacion,
          o.estado,
          fila.lease_id,
          fila.tx_hash,
          fila.motivo,
          fila.autorizador,
          o.actualizadaEn,
        ],
      );
      await cliente.query("COMMIT");
    } catch (error) {
      await cliente.query("ROLLBACK");
      if (error instanceof DatabaseError && error.constraint === "operacion_en_vuelo") {
        throw new OperacionEnCurso(o.contratoId, (await this.buscarEnVuelo(o.contratoId)) ?? "desconocida");
      }
      throw error;
    } finally {
      cliente.release();
    }
  }
}

function aFila(o: OperacionArriendo): Fila {
  const fila: Fila = {
    operacion_id: o.operacionId,
    contrato_id: o.contratoId,
    operacion: o.instruccion.operacion,
    instruccion: o.instruccion,
    lease_id: o.leaseId ?? null,
    vence_en: o.venceEn === undefined ? null : String(o.venceEn),
    estado: o.estado,
    autorizador: o.autorizacion?.administrador ?? null,
    decision_motivo_hash: o.autorizacion?.motivoHash ?? null,
    tx_hash: o.txHash ?? null,
    transaccion_firmada: null,
    bloque: null,
    efecto: null,
    arriendo: null,
    motivo: null,
    detalle: null,
    creada_en: o.creadaEn,
    actualizada_en: o.actualizadaEn,
  };
  switch (o.estado) {
    case "PENDIENTE":
      return { ...fila, transaccion_firmada: o.transaccionFirmada };
    case "CONFIRMADA":
      return { ...fila, bloque: String(o.bloque), efecto: o.efecto, arriendo: o.arriendo };
    case "RECHAZADA":
      return { ...fila, motivo: o.motivo, detalle: o.detalle };
  }
}

function aDominio(f: Fila): OperacionArriendo {
  const base = {
    operacionId: f.operacion_id,
    contratoId: f.contrato_id,
    instruccion: f.instruccion,
    ...(f.lease_id ? { leaseId: f.lease_id } : {}),
    ...(f.vence_en === null ? {} : { venceEn: Number(f.vence_en) }),
    ...(f.autorizador
      ? { autorizacion: { administrador: f.autorizador, motivoHash: requerido(f.decision_motivo_hash) } }
      : {}),
    creadaEn: f.creada_en,
    actualizadaEn: f.actualizada_en,
  };
  switch (f.estado) {
    case "PENDIENTE":
      return {
        ...base,
        estado: f.estado,
        txHash: requerido(f.tx_hash),
        transaccionFirmada: requerido(f.transaccion_firmada),
      };
    case "CONFIRMADA":
      return {
        ...base,
        estado: f.estado,
        leaseId: requerido(f.lease_id),
        txHash: requerido(f.tx_hash),
        bloque: Number(requerido(f.bloque)),
        efecto: requerido(f.efecto),
        arriendo: requerido(f.arriendo),
      };
    case "RECHAZADA":
      return {
        ...base,
        estado: f.estado,
        motivo: requerido(f.motivo),
        detalle: f.detalle ?? "",
        ...(f.tx_hash ? { txHash: f.tx_hash } : {}),
      };
  }
}

/** node-postgres convierte los arreglos de JavaScript en arreglos de PostgreSQL: el jsonb va como texto. */
const json = (valor: unknown): string | null => (valor === null ? null : JSON.stringify(valor));

function requerido<T>(valor: T | null): T {
  if (valor === null) throw new Error("Fila de operación incoherente: falta un campo obligatorio");
  return valor;
}
