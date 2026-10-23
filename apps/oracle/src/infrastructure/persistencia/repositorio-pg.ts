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
  revisor: Direccion | null;
  revision_motivo_hash: Hex | null;
  revocador: Direccion | null;
  revocacion_motivo_hash: Hex | null;
  revocacion_tx_hash: Hex | null;
  revocacion_firmada: Hex | null;
  revocacion_bloque: string | null;
  creada_en: Date;
  actualizada_en: Date;
}

const COLUMNAS = [
  "documento_id",
  "doc_hash",
  "receptor",
  "estado",
  "tx_hash",
  "transaccion_firmada",
  "eas_uid",
  "bloque",
  "motivo",
  "detalle",
  "revisor",
  "revision_motivo_hash",
  "revocador",
  "revocacion_motivo_hash",
  "revocacion_tx_hash",
  "revocacion_firmada",
  "revocacion_bloque",
  "creada_en",
  "actualizada_en",
] as const satisfies readonly (keyof Fila)[];

// documento_id y doc_hash no cambian (el caso de uso rechaza otro docHash) y creada_en es la del primer registro.
const UPSERT = `INSERT INTO oraculo.atestacion (${COLUMNAS.join(", ")})
  VALUES (${COLUMNAS.map((_, i) => `$${i + 1}`).join(", ")})
  ON CONFLICT (documento_id) DO UPDATE SET
  ${COLUMNAS.filter((c) => !["documento_id", "doc_hash", "creada_en"].includes(c))
    .map((c) => `${c} = EXCLUDED.${c}`)
    .join(", ")}`;

export class RepositorioAtestacionesPg implements RepositorioAtestaciones {
  constructor(private readonly pool: Pool) {}

  async buscar(documentoId: string): Promise<Atestacion | null> {
    const { rows } = await this.pool.query<Fila>("SELECT * FROM oraculo.atestacion WHERE documento_id = $1", [
      documentoId,
    ]);
    return rows[0] ? aDominio(rows[0]) : null;
  }

  async guardar(a: Atestacion): Promise<void> {
    const fila = aFila(a);
    const revocando = a.estado === "REVOCANDO" || a.estado === "REVOCADA";
    const cliente = await this.pool.connect();
    try {
      await cliente.query("BEGIN");
      await cliente.query(
        UPSERT,
        COLUMNAS.map((c) => fila[c]),
      );
      await cliente.query(
        `INSERT INTO oraculo.bitacora (documento_id, estado, tx_hash, eas_uid, motivo, actor, registrado_en)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          a.documentoId,
          a.estado,
          revocando ? fila.revocacion_tx_hash : fila.tx_hash,
          fila.eas_uid,
          fila.motivo,
          revocando ? fila.revocador : a.estado === "PENDIENTE" ? fila.revisor : null,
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

function aFila(a: Atestacion): Fila {
  const fila: Fila = {
    documento_id: a.documentoId,
    doc_hash: a.docHash.toLowerCase() as Hex,
    receptor: a.receptor,
    estado: a.estado,
    tx_hash: a.estado === "RECHAZADA" ? (a.txHash ?? null) : a.txHash,
    transaccion_firmada: null,
    eas_uid: null,
    bloque: null,
    motivo: null,
    detalle: null,
    revisor: a.revision?.revisor ?? null,
    revision_motivo_hash: a.revision?.motivoHash ?? null,
    revocador: null,
    revocacion_motivo_hash: null,
    revocacion_tx_hash: null,
    revocacion_firmada: null,
    revocacion_bloque: null,
    creada_en: a.creadaEn,
    actualizada_en: a.actualizadaEn,
  };
  switch (a.estado) {
    case "PENDIENTE":
      return { ...fila, transaccion_firmada: a.transaccionFirmada };
    case "RECHAZADA":
      return { ...fila, motivo: a.motivo, detalle: a.detalle };
    case "CONFIRMADA":
      return { ...fila, eas_uid: a.easUid, bloque: String(a.bloque) };
    case "REVOCANDO":
    case "REVOCADA": {
      const { revocacion } = a;
      return {
        ...fila,
        eas_uid: a.easUid,
        bloque: String(a.bloque),
        revocador: revocacion.revocador,
        revocacion_motivo_hash: revocacion.motivoHash,
        revocacion_tx_hash: revocacion.txHash,
        ...("transaccionFirmada" in revocacion
          ? { revocacion_firmada: revocacion.transaccionFirmada }
          : { revocacion_bloque: String(revocacion.bloque) }),
      };
    }
  }
}

function aDominio(f: Fila): Atestacion {
  const base = {
    documentoId: f.documento_id,
    docHash: f.doc_hash,
    receptor: f.receptor,
    ...(f.revisor ? { revision: { revisor: f.revisor, motivoHash: requerido(f.revision_motivo_hash) } } : {}),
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
    case "RECHAZADA":
      return {
        ...base,
        estado: f.estado,
        motivo: requerido(f.motivo),
        detalle: f.detalle ?? "",
        ...(f.tx_hash ? { txHash: f.tx_hash } : {}),
      };
    default: {
      const confirmada = {
        ...base,
        txHash: requerido(f.tx_hash),
        easUid: requerido(f.eas_uid),
        bloque: Number(requerido(f.bloque)),
      };
      if (f.estado === "CONFIRMADA") return { ...confirmada, estado: f.estado };
      const revocacion = {
        revocador: requerido(f.revocador),
        motivoHash: requerido(f.revocacion_motivo_hash),
        txHash: requerido(f.revocacion_tx_hash),
      };
      return f.estado === "REVOCANDO"
        ? {
            ...confirmada,
            estado: f.estado,
            revocacion: { ...revocacion, transaccionFirmada: requerido(f.revocacion_firmada) },
          }
        : {
            ...confirmada,
            estado: f.estado,
            revocacion: { ...revocacion, bloque: Number(requerido(f.revocacion_bloque)) },
          };
    }
  }
}

function requerido<T>(valor: T | null): T {
  if (valor === null) throw new Error("Fila de atestación incoherente: falta un campo obligatorio");
  return valor;
}
