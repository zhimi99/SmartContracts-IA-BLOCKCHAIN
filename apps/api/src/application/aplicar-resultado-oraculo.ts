import { aplicarResultadoOraculo, type ResultadoOraculo } from "../domain/documento.js";
import { estadoSegunDocumentos } from "../domain/expediente.js";
import type { Documento, TipoEvento } from "../domain/modelos.js";
import type { Repositorios } from "../domain/puertos.js";
import type { Dependencias } from "./dependencias.js";
import { emitirEvento } from "./salida.js";

const ACTOR = "sistema:oraculo";

const ACCIONES = {
  ATESTADO: "atestacion.confirmada",
  RECHAZADO: "atestacion.rechazada",
  REVOCADO: "revocacion.confirmada",
  REVOCACION_RECHAZADA: "revocacion.rechazada",
} as const;

const EVENTOS: Partial<Record<ResultadoOraculo["estado"], TipoEvento>> = {
  ATESTADO: "documento.validado",
  RECHAZADO: "documento.rechazado",
  REVOCADO: "documento.revocado",
};

/**
 * Aplica `oraculo.resultado-atestacion` (cola `api.resultados-oraculo`). Los resultados pueden repetirse o
 * llegar en desorden: la regla vive en `aplicarResultadoOraculo`. Si el expediente completa sus documentos
 * obligatorios atestados, pasa a APROBADO; si se revoca uno, vuelve a EN_VALIDACION.
 */
export class AplicarResultadoOraculo {
  constructor(private readonly d: Dependencias) {}

  async ejecutar(resultado: ResultadoOraculo): Promise<Documento["estado"] | "IGNORADO"> {
    const { uow, reloj, ids } = this.d;
    return uow.ejecutar(async (r) => {
      const encontrado = await r.documentos.buscar(resultado.documentoId);
      const expediente = encontrado && (await r.expedientes.bloquear(encontrado.expedienteId));
      const documento = expediente && (await r.documentos.buscar(resultado.documentoId));
      if (!expediente || !documento) return "IGNORADO";

      const aplicado = aplicarResultadoOraculo(documento, resultado);
      if (!aplicado) return "IGNORADO";
      const ahora = reloj.ahora();
      if (aplicado.documento !== documento) await r.documentos.actualizar(aplicado.documento);
      await cerrarRevocacion(r, resultado, ahora);
      await r.bitacora.registrar(
        {
          actor: ACTOR,
          accion: ACCIONES[resultado.estado],
          entidad: `documento:${documento.id}`,
          detalle: detalle(resultado),
        },
        ahora,
      );
      const evento = EVENTOS[resultado.estado];
      if (evento) await emitirEvento(r, ids, ahora, evento, expediente, aplicado.documento);

      const estado = estadoSegunDocumentos(expediente, await r.documentos.listarPorExpediente(expediente.id));
      if (estado !== expediente.estado) {
        await r.expedientes.actualizarEstado(expediente.id, estado, ahora);
        if (estado === "APROBADO") await emitirEvento(r, ids, ahora, "expediente.aprobado", expediente);
      }
      return aplicado.documento.estado;
    });
  }
}

/** La revocación en curso se cierra con el desenlace del oráculo. */
async function cerrarRevocacion(r: Repositorios, resultado: ResultadoOraculo, ahora: Date): Promise<void> {
  if (resultado.estado !== "REVOCADO" && resultado.estado !== "REVOCACION_RECHAZADA") return;
  const enCurso = await r.revocaciones.enCurso(resultado.documentoId);
  if (!enCurso) return;
  await r.revocaciones.actualizar(
    resultado.estado === "REVOCADO"
      ? { ...enCurso, estado: "CONFIRMADA", actualizadaEn: ahora }
      : {
          ...enCurso,
          estado: "RECHAZADA",
          rechazoMotivo: resultado.motivo,
          ...(resultado.detalle ? { rechazoDetalle: resultado.detalle } : {}),
          actualizadaEn: ahora,
        },
  );
}

/** Lo que se guarda en la bitácora: datos on-chain y motivos, sin datos personales. */
function detalle(resultado: ResultadoOraculo): Record<string, unknown> {
  const { documentoId: _, ocurridoEn, ...resto } = resultado;
  return { ...resto, ocurridoEn: ocurridoEn.toISOString() };
}
