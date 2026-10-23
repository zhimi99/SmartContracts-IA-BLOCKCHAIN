import type { Pool } from "pg";
import type { Atestacion, Direccion, EstadoAtestacion, Hex, MotivoRechazo } from "../../domain/modelos.js";
import type { RepositorioAtestaciones } from "../../domain/puertos.js";

interface Fila {
  documento_id: string;
  doc_hash: Hex;
  receptor: Direccion;
  estado: EstadoAtestacion;
  tx_hash: Hex | null;
  transaccion_firmada: Hex | null;
  eas_uid: Hex | null;
  bloque: string | null;
  motivo: MotivoRechazo | null;
  detalle: string | null;
  creada_en: Date;
  actualizada_en: Date;
}

export class RepositorioAtestacionesPg implements RepositorioAtestaciones {
  constructor(private readonly pool: Pool) {}

  async buscar(documentoId: string): Promise<Atestacion | null> {
    const { rows } = await this.pool.query<Fila>("SELECT * FROM oraculo.atestacion WHERE documento_id = $1", [
      documentoId,
    ]);
    return rows[0] ? aDominio(rows[0]) : null;
  }

  async guardar(a: Atestacion): Promise<void> {
    const txHash = a.estado === "RECHAZADA" ? (a.txHash ?? null) : a.txHash;
    const cliente = await this.pool.connect();
    try {
      await cliente.query("BEGIN");
      await cliente.query(
        `INSERT INTO oraculo.atestacion
           (documento_id, doc_hash, receptor, estado, tx_hash, transaccion_firmada, eas_uid, bloque,
            motivo, detalle, creada_en, actualizada_en)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (documento_id) DO UPDATE SET
           estado = EXCLUDED.estado, tx_hash = EXCLUDED.tx_hash,
           transaccion_firmada = EXCLUDED.transaccion_firmada, eas_uid = EXCLUDED.eas_uid,
           bloque = EXCLUDED.bloque, motivo = EXCLUDED.motivo, detalle = EXCLUDED.detalle,
           actualizada_en = EXCLUDED.actualizada_en`,
        [
          a.documentoId,
          a.docHash.toLowerCase(),
          a.receptor,
          a.estado,
          txHash,
          a.estado === "PENDIENTE" ? a.transaccionFirmada : null,
          a.estado === "CONFIRMADA" ? a.easUid : null,
          a.estado === "CONFIRMADA" ? a.bloque : null,
          a.estado === "RECHAZADA" ? a.motivo : null,
          a.estado === "RECHAZADA" ? a.detalle : null,
          a.creadaEn,
          a.actualizadaEn,
        ],
      );
      await cliente.query(
        `INSERT INTO oraculo.bitacora (documento_id, estado, tx_hash, eas_uid, motivo, registrado_en)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          a.documentoId,
          a.estado,
          txHash,
          a.estado === "CONFIRMADA" ? a.easUid : null,
          a.estado === "RECHAZADA" ? a.motivo : null,
          a.actualizadaEn,
        ],
      );
      await cliente.query("COMMIT");
    } catch (error) {
      await cliente.query("ROLLBACK");
      throw error;
    } finally {
      cliente.release();
    }
  }
}

function aDominio(f: Fila): Atestacion {
  const base = {
    documentoId: f.documento_id,
    docHash: f.doc_hash,
    receptor: f.receptor,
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
        txHash: requerido(f.tx_hash),
        easUid: requerido(f.eas_uid),
        bloque: Number(requerido(f.bloque)),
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

function requerido<T>(valor: T | null): T {
  if (valor === null) throw new Error("Fila de atestación incoherente: falta un campo obligatorio");
  return valor;
}
