import { Conflicto } from "./errores.js";
import type { Atestacion, DecisionHumana, DecisionIa, Documento, EstadoDocumento, Hex } from "./modelos.js";

/**
 * Máquina de estados del documento (ADR 0017):
 *
 * RECIBIDO → PROCESANDO → APROBADO | REVISION_HUMANA | RECHAZADO
 * REVISION_HUMANA → APROBADO | RECHAZADO (decisión del administrador)
 * APROBADO → ATESTADO | RECHAZADO (resultado del oráculo) → REVOCADO
 *
 * Las funciones son puras: devuelven el documento nuevo o fallan con `Conflicto`.
 */

/** Desenlace de un trabajo del oráculo (`oraculo.resultado-atestacion`). */
export type ResultadoOraculo =
  | {
      readonly estado: "ATESTADO";
      readonly documentoId: string;
      readonly ocurridoEn: Date;
      readonly easUid: Hex;
      readonly txHash: Hex;
      readonly bloque: number;
      readonly receptor: Hex;
      readonly revisor?: Hex;
    }
  | {
      readonly estado: "REVOCADO";
      readonly documentoId: string;
      readonly ocurridoEn: Date;
      readonly easUid: Hex;
      readonly txHash: Hex;
      readonly bloque: number;
      readonly revocador: Hex;
    }
  | {
      readonly estado: "RECHAZADO" | "REVOCACION_RECHAZADA";
      readonly documentoId: string;
      readonly ocurridoEn: Date;
      readonly motivo: string;
      readonly detalle?: string;
    };

/** El documento vigente de una parte bloquea otro del mismo tipo; los rechazados y revocados no. */
export function esVigente(documento: Documento): boolean {
  return documento.estado !== "RECHAZADO" && documento.estado !== "REVOCADO";
}

export function puedeValidarse(documento: Documento): boolean {
  return documento.estado === "RECIBIDO" || documento.estado === "PROCESANDO";
}

export function iniciarValidacion(documento: Documento, ahora: Date): Documento {
  exigir(documento, ["RECIBIDO", "PROCESANDO"], "iniciar su validación");
  return { ...documento, estado: "PROCESANDO", actualizadoEn: ahora };
}

/** Aplica la decisión firmada del IDP. */
export function registrarDecisionIa(documento: Documento, decision: DecisionIa, ahora: Date): Documento {
  exigir(documento, ["PROCESANDO"], "registrar el resultado del motor IA");
  return conEstado(
    documento,
    decision,
    ahora,
    decision === "RECHAZADO" ? "Rechazado por el motor IA" : undefined,
  );
}

/** Rechazo sin resultado del IDP: documento ilegible, formato no soportado o motor no disponible. */
export function rechazarSinValidacion(documento: Documento, motivo: string, ahora: Date): Documento {
  exigir(documento, ["RECIBIDO", "PROCESANDO"], "rechazarlo");
  return conEstado(documento, "RECHAZADO", ahora, motivo);
}

export function decidirRevision(documento: Documento, decision: DecisionHumana, ahora: Date): Documento {
  exigir(documento, ["REVISION_HUMANA"], "decidir su revisión");
  return conEstado(
    documento,
    decision,
    ahora,
    decision === "RECHAZADO" ? "Rechazado en revisión humana" : undefined,
  );
}

export function exigirRevocable(documento: Documento): Atestacion {
  exigir(documento, ["ATESTADO"], "revocar su atestación");
  if (!documento.atestacion) throw new Conflicto("El documento no tiene atestación registrada");
  return documento.atestacion;
}

export type EfectoOraculo = ResultadoOraculo["estado"];

/**
 * Aplica un resultado del oráculo de forma idempotente. Los resultados pueden repetirse o llegar en desorden
 * (ADR 0015): ATESTADO y REVOCADO prevalecen sobre RECHAZADO, y un rechazo anterior al último resultado
 * aplicado se descarta. Devuelve `null` si el resultado no cambia nada.
 */
export function aplicarResultadoOraculo(
  documento: Documento,
  resultado: ResultadoOraculo,
): { documento: Documento; efecto: EfectoOraculo } | null {
  const { ocurridoEn } = resultado;
  switch (resultado.estado) {
    case "ATESTADO": {
      if (documento.estado !== "APROBADO" && documento.estado !== "RECHAZADO") return null;
      const { motivoRechazo: _, ...resto } = documento;
      const atestacion: Atestacion = {
        easUid: resultado.easUid,
        txHash: resultado.txHash,
        bloque: resultado.bloque,
        receptor: resultado.receptor,
        ...(resultado.revisor ? { revisor: resultado.revisor } : {}),
        atestadaEn: ocurridoEn,
      };
      return {
        documento: {
          ...resto,
          estado: "ATESTADO",
          atestacion,
          oraculoOcurridoEn: ocurridoEn,
          actualizadoEn: ocurridoEn,
        },
        efecto: "ATESTADO",
      };
    }
    case "RECHAZADO": {
      if (documento.estado !== "APROBADO") return null;
      if (documento.oraculoOcurridoEn && ocurridoEn < documento.oraculoOcurridoEn) return null;
      const motivo = resultado.detalle ? `${resultado.motivo}: ${resultado.detalle}` : resultado.motivo;
      return {
        documento: {
          ...conEstado(documento, "RECHAZADO", ocurridoEn, motivo),
          oraculoOcurridoEn: ocurridoEn,
        },
        efecto: "RECHAZADO",
      };
    }
    case "REVOCADO": {
      if (documento.estado !== "ATESTADO" || !documento.atestacion) return null;
      return {
        documento: {
          ...documento,
          estado: "REVOCADO",
          atestacion: {
            ...documento.atestacion,
            revocador: resultado.revocador,
            revocacionTx: resultado.txHash,
            revocacionBloque: resultado.bloque,
            revocadaEn: ocurridoEn,
          },
          oraculoOcurridoEn: ocurridoEn,
          actualizadoEn: ocurridoEn,
        },
        efecto: "REVOCADO",
      };
    }
    case "REVOCACION_RECHAZADA":
      // La atestación sigue vigente; el caso de uso registra el motivo en la revocación.
      return documento.estado === "ATESTADO" ? { documento, efecto: "REVOCACION_RECHAZADA" } : null;
  }
}

function conEstado(documento: Documento, estado: EstadoDocumento, ahora: Date, motivo?: string): Documento {
  const { motivoRechazo: _, ...resto } = documento;
  return { ...resto, estado, actualizadoEn: ahora, ...(motivo ? { motivoRechazo: motivo } : {}) };
}

function exigir(documento: Documento, estados: readonly EstadoDocumento[], accion: string): void {
  if (!estados.includes(documento.estado)) {
    throw new Conflicto(`El documento está ${documento.estado}: no se puede ${accion}`);
  }
}
