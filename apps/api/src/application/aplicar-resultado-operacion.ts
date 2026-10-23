import { aplicarResultadoOperacion, type ResultadoOperacion } from "../domain/contrato.js";
import type { EstadoExpediente, EstadoOperacion } from "../domain/modelos.js";
import { textoPlano } from "./contratos.js";
import type { Dependencias } from "./dependencias.js";
import { emitirEvento } from "./salida.js";

const ACTOR = "sistema:oraculo";

/** Estado del expediente cuando el arriendo queda registrado on-chain o se termina. */
const EXPEDIENTE: Partial<Record<ResultadoOperacion["tipo"], EstadoExpediente>> = {
  CREAR: "CONTRATADO",
  TERMINAR: "CERRADO",
};

/**
 * Aplica `oraculo.resultado-operacion` (cola `api.resultados-oraculo`, ADR 0016). El oráculo puede repetirlo:
 * la regla de idempotencia y de orden vive en `aplicarResultadoOperacion`. El contrato toma el estado on-chain
 * del arriendo, y el expediente pasa a CONTRATADO al registrarse y a CERRADO al terminarse.
 */
export class AplicarResultadoOperacion {
  constructor(private readonly d: Dependencias) {}

  async ejecutar(resultado: ResultadoOperacion): Promise<EstadoOperacion | "IGNORADO"> {
    const { uow, reloj, ids } = this.d;
    return uow.ejecutar(async (r) => {
      // Mismo orden de bloqueo que al generar el contrato: primero el expediente, después el contrato.
      const encontrada = await r.operaciones.buscar(resultado.operacionId);
      const delContrato = encontrada && (await r.contratos.buscar(encontrada.contratoId));
      if (!delContrato) return "IGNORADO";
      const expediente = await r.expedientes.bloquear(delContrato.expedienteId);
      const contrato = await r.contratos.bloquear(delContrato.id);
      const operacion = await r.operaciones.buscar(resultado.operacionId);
      if (!contrato || !operacion || !expediente) return "IGNORADO";

      const aplicado = aplicarResultadoOperacion(contrato, operacion, resultado);
      if (!aplicado) return "IGNORADO";
      const ahora = reloj.ahora();
      await r.operaciones.actualizar(aplicado.operacion);
      if (aplicado.contrato !== contrato) await r.contratos.actualizar(aplicado.contrato);
      await r.bitacora.registrar(
        {
          actor: ACTOR,
          accion: resultado.estado === "EJECUTADA" ? "operacion.ejecutada" : "operacion.rechazada",
          entidad: `contrato:${contrato.id}`,
          detalle: detalle(resultado),
        },
        ahora,
      );
      if (aplicado.evento) {
        await emitirEvento(r, ids, ahora, aplicado.evento, expediente, undefined, aplicado.contrato);
      }
      const estado = resultado.estado === "EJECUTADA" ? EXPEDIENTE[resultado.tipo] : undefined;
      if (estado && estado !== expediente.estado)
        await r.expedientes.actualizarEstado(expediente.id, estado, ahora);
      return aplicado.operacion.estado;
    });
  }
}

/** Datos on-chain y motivos, sin datos personales; los montos en centavos como texto. */
function detalle(resultado: ResultadoOperacion): Record<string, unknown> {
  const { contratoId: _, ocurridoEn, ...resto } = resultado;
  if (resto.estado === "RECHAZADA") return { ...resto, ocurridoEn: ocurridoEn.toISOString() };
  return {
    ...resto,
    efecto: textoPlano(resto.efecto),
    arriendo: textoPlano(resto.arriendo),
    ocurridoEn: ocurridoEn.toISOString(),
  };
}
