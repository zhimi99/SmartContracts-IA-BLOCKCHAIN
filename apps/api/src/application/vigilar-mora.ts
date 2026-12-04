import { periodoEnMora } from "../domain/contrato.js";
import { Conflicto } from "../domain/errores.js";
import type { OperacionContrato } from "../domain/modelos.js";
import { pagosHabilitados } from "./contratos.js";
import type { Dependencias } from "./dependencias.js";
import { pedirOperacion } from "./salida.js";

const ACTOR = "sistema:vigilante-mora";

/** Un rechazo del oráculo para el mismo período no se reintenta antes de este plazo. */
const ESPERA_TRAS_RECHAZO_MS = 24 * 60 * 60 * 1000;

/**
 * Vigilancia de mora (ADR 0019): pide al oráculo `MARCAR_MORA` para cada contrato ACTIVO cuyo período
 * pendiente superó el plazo de gracia. No lleva decisión del administrador (ADR 0016): el vencimiento sale
 * del calendario fijado on-chain y el `LeaseManager` vuelve a comprobar el plazo con la hora del bloque.
 *
 * Omite el contrato si tiene otra operación en vuelo o un pago del período esperando aprobación, porque ese
 * pago puede haber llegado a tiempo.
 *
 * Es parte del módulo de pagos (ADR 0030): con el módulo apagado no marca nada.
 */
export class VigilarMora {
  constructor(private readonly d: Dependencias) {}

  /** Devuelve cuántos contratos se enviaron a marcar en mora. */
  async ejecutar(): Promise<number> {
    if (!pagosHabilitados(this.d)) return 0;
    const { uow } = this.d;
    const candidatos = await uow.ejecutar((r) => r.contratos.listarActivos());
    let marcados = 0;
    for (const contratoId of candidatos) {
      try {
        if (await this.revisar(contratoId)) marcados++;
      } catch (error) {
        // El período ya tiene su marca de mora vigente (índice `operacion_vigente`): no hay nada que hacer.
        if (!(error instanceof Conflicto)) throw error;
      }
    }
    return marcados;
  }

  private revisar(contratoId: string): Promise<boolean> {
    const { uow, reloj, ids } = this.d;
    return uow.ejecutar(async (r) => {
      const contrato = await r.contratos.bloquear(contratoId);
      if (!contrato) return false;
      const ahora = reloj.ahora();
      const periodo = periodoEnMora(contrato, ahora);
      if (periodo === undefined) return false;
      const operaciones = await r.operaciones.listarPorContrato(contratoId);
      if (!puedeMarcar(operaciones, periodo, ahora)) return false;

      const operacion: OperacionContrato = {
        id: ids.uuid(),
        contratoId,
        parametros: { tipo: "MARCAR_MORA", periodo },
        estado: "ENVIADA",
        solicitadaPor: ACTOR,
        creadaEn: ahora,
        actualizadaEn: ahora,
      };
      await r.operaciones.crear(operacion);
      await pedirOperacion(r, ids, ahora, contrato, operacion);
      await r.bitacora.registrar(
        {
          actor: ACTOR,
          accion: "mora.detectada",
          entidad: `contrato:${contratoId}`,
          detalle: {
            operacionId: operacion.id,
            tipo: "MARCAR_MORA",
            periodo,
            vence: contrato.calendario[periodo]?.vence,
            diasGracia: contrato.diasGracia,
          },
        },
        ahora,
      );
      return true;
    });
  }
}

function puedeMarcar(operaciones: readonly OperacionContrato[], periodo: number, ahora: Date): boolean {
  if (operaciones.some((o) => o.estado === "ENVIADA")) return false;
  const delPeriodo = operaciones.filter(
    (o) =>
      (o.parametros.tipo === "MARCAR_MORA" || o.parametros.tipo === "REGISTRAR_PAGO") &&
      o.parametros.periodo === periodo,
  );
  if (delPeriodo.some((o) => o.parametros.tipo === "REGISTRAR_PAGO" && o.estado === "PENDIENTE_APROBACION")) {
    return false;
  }
  const marcas = delPeriodo.filter((o) => o.parametros.tipo === "MARCAR_MORA");
  if (marcas.some((o) => o.estado !== "RECHAZADA")) return false;
  return !marcas.some((o) => ahora.getTime() - o.actualizadaEn.getTime() < ESPERA_TRAS_RECHAZO_MS);
}
