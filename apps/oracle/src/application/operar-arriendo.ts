import {
  type Arriendo,
  type Autorizacion,
  mismaOperacion,
  type OperacionArriendo,
  type OperacionConfirmada,
  type OperacionPendiente,
  type OperacionRechazada,
  type RechazoOperacion,
  type ResultadoOperacion,
  requiereDecision,
  resultadoOperacion,
  type SolicitudOperacion,
} from "../domain/arriendo.js";
import { FirmaInvalida, OperacionEnCurso, SimulacionRevertida } from "../domain/errores.js";
import type { TransaccionPreparada } from "../domain/modelos.js";
import type { ContextoOperacion } from "../domain/politica.js";
import type { ConfirmacionOperacion, DatosOperacion } from "../domain/puertos.js";
import type { DependenciasArriendos } from "./dependencias.js";
import { confirmarTransaccion, type TransaccionConfirmada } from "./transaccion.js";

type Evaluacion =
  | { readonly rechazo: RechazoOperacion }
  | { readonly datos: DatosOperacion; readonly autorizacion?: Autorizacion };

/**
 * Ejecuta en el `LeaseManager` una operación del arriendo una sola vez por `operacionId` (ADR 0016), con la
 * misma transacción prefirmada y persistida antes de difundirse que las atestaciones (ADR 0014).
 *
 * Las operaciones de un contrato van de a una: mientras una tiene su transacción en vuelo, la siguiente falla
 * con `OperacionEnCurso` y la cola la reintenta. Así un pago no se firma contra un período que está por cambiar.
 */
export class OperarArriendo {
  constructor(private readonly d: DependenciasArriendos) {}

  async ejecutar(solicitud: SolicitudOperacion): Promise<ResultadoOperacion> {
    const previa = await this.d.repositorio.buscar(solicitud.operacionId);

    if (previa && !mismaOperacion(previa, solicitud)) {
      // Otro contenido con el mismo operacionId: no se toca lo ya registrado.
      const resultado: ResultadoOperacion = {
        estado: "RECHAZADA",
        operacionId: solicitud.operacionId,
        contratoId: solicitud.contratoId,
        operacion: solicitud.instruccion.operacion,
        motivo: "CONFLICTO_DE_OPERACION",
        detalle: `La operación ya está registrada como ${previa.instruccion.operacion} del contrato ${previa.contratoId}`,
      };
      await this.d.publicador.publicarOperacion(resultado);
      return resultado;
    }
    if (previa?.estado === "PENDIENTE") return this.confirmar(previa);
    if (previa?.estado === "CONFIRMADA") return this.publicar(previa);

    const enVuelo = await this.d.repositorio.buscarEnVuelo(solicitud.contratoId);
    if (enVuelo) throw new OperacionEnCurso(solicitud.contratoId, enVuelo);

    // Sin registro, o con un rechazo que no dejó nada en la cadena: esta solicitud se evalúa (ADR 0015).
    const registrada = await this.registrar(solicitud, previa?.creadaEn);
    if (registrada.estado === "RECHAZADA") return this.publicar(registrada);
    return this.confirmar(registrada);
  }

  private async registrar(
    solicitud: SolicitudOperacion,
    creadaEn?: Date,
  ): Promise<OperacionPendiente | OperacionRechazada> {
    const ahora = this.d.reloj.ahora();
    const arriendo = await this.d.repositorio.buscarArriendo(solicitud.contratoId);
    const base = {
      operacionId: solicitud.operacionId,
      contratoId: solicitud.contratoId,
      instruccion: solicitud.instruccion,
      ...(arriendo ? { leaseId: arriendo.leaseId } : {}),
      creadaEn: creadaEn ?? ahora,
      actualizadaEn: ahora,
    };
    const evaluacion = await this.evaluar(solicitud, arriendo);
    if ("rechazo" in evaluacion) return this.guardar({ ...base, estado: "RECHAZADA", ...evaluacion.rechazo });

    const { datos, autorizacion } = evaluacion;
    try {
      const transaccion = await this.d.ledger.prepararOperacion(datos);
      return this.guardar({
        ...base,
        ...(datos.venceEn === undefined ? {} : { venceEn: datos.venceEn }),
        ...(autorizacion ? { autorizacion } : {}),
        estado: "PENDIENTE",
        ...transaccion,
      });
    } catch (error) {
      if (!(error instanceof SimulacionRevertida)) throw error;
      return this.guardar({
        ...base,
        estado: "RECHAZADA",
        motivo: "TRANSACCION_REVERTIDA",
        detalle: error.message,
      });
    }
  }

  /**
   * Verifica la decisión del administrador, lee el período pendiente on-chain si hace falta y aplica la
   * política. Devuelve la llamada al contrato, con el vencimiento tomado del calendario del arriendo.
   */
  private async evaluar(solicitud: SolicitudOperacion, arriendo: Arriendo | null): Promise<Evaluacion> {
    const { verificador, politica, ledger, reloj } = this.d;
    const { instruccion, decisionAdministrador: decision } = solicitud;

    let contexto: ContextoOperacion = { arriendo };
    if (decision && requiereDecision(instruccion)) {
      try {
        const administrador = await verificador.recuperarAutorizador(solicitud, decision);
        contexto = {
          ...contexto,
          decision: { administrador, parametrosHash: verificador.hashParametros(instruccion) },
        };
      } catch (error) {
        if (!(error instanceof FirmaInvalida)) throw error;
        return {
          rechazo: { motivo: "DECISION_INVALIDA", detalle: `Firma del administrador: ${error.message}` },
        };
      }
    }
    if (arriendo && "periodo" in instruccion) {
      const { periodosPagados } = await ledger.consultarArriendo(arriendo.leaseId);
      contexto = { ...contexto, periodosPagados };
    }

    const rechazo = politica.evaluarOperacion(solicitud, contexto, reloj.ahora());
    if (rechazo) return { rechazo };

    const venceEn =
      arriendo && "periodo" in instruccion ? arriendo.calendario[instruccion.periodo] : undefined;
    return {
      datos: {
        instruccion,
        ...(arriendo ? { leaseId: arriendo.leaseId } : {}),
        ...(venceEn === undefined ? {} : { venceEn }),
      },
      ...(decision && contexto.decision
        ? {
            autorizacion: { administrador: contexto.decision.administrador, motivoHash: decision.motivoHash },
          }
        : {}),
    };
  }

  private async confirmar(pendiente: OperacionPendiente): Promise<ResultadoOperacion> {
    let confirmada: TransaccionConfirmada<ConfirmacionOperacion>;
    try {
      confirmada = await confirmarTransaccion(this.d.ledger, pendiente, () => this.reemplazar(pendiente));
    } catch (error) {
      if (!(error instanceof SimulacionRevertida)) throw error;
      // Otra transacción consumió el nonce y la operación ya no pasaría: no quedó nada en la cadena.
      const { transaccionFirmada: _, txHash: __, ...base } = pendiente;
      return this.publicar(
        await this.guardar({
          ...base,
          estado: "RECHAZADA",
          motivo: "TRANSACCION_REVERTIDA",
          detalle: error.message,
          actualizadaEn: this.d.reloj.ahora(),
        }),
      );
    }

    const { transaccion, confirmacion } = confirmada;
    const { transaccionFirmada: _, ...base } = { ...pendiente, ...transaccion };
    const leaseId = pendiente.leaseId ?? confirmacion.leaseId;
    if (!confirmacion.exitosa || !leaseId) {
      return this.publicar(
        await this.guardar({
          ...base,
          estado: "RECHAZADA",
          motivo: "TRANSACCION_REVERTIDA",
          detalle: `La transacción ${transaccion.txHash} revirtió en el bloque ${confirmacion.bloque}`,
          actualizadaEn: this.d.reloj.ahora(),
        }),
      );
    }
    const arriendo = await this.d.ledger.consultarArriendo(leaseId, confirmacion.bloque);
    const resultado: OperacionConfirmada = {
      ...base,
      estado: "CONFIRMADA",
      leaseId,
      bloque: confirmacion.bloque,
      efecto: confirmacion.efecto,
      arriendo,
      actualizadaEn: this.d.reloj.ahora(),
    };
    return this.publicar(await this.guardar(resultado));
  }

  private async reemplazar(pendiente: OperacionPendiente): Promise<TransaccionPreparada> {
    const { instruccion, leaseId, venceEn } = pendiente;
    const transaccion = await this.d.ledger.prepararOperacion({
      instruccion,
      ...(leaseId ? { leaseId } : {}),
      ...(venceEn === undefined ? {} : { venceEn }),
    });
    return this.guardar({ ...pendiente, ...transaccion, actualizadaEn: this.d.reloj.ahora() });
  }

  private async guardar<T extends OperacionArriendo>(operacion: T): Promise<T> {
    await this.d.repositorio.guardar(operacion);
    return operacion;
  }

  private async publicar(operacion: OperacionConfirmada | OperacionRechazada): Promise<ResultadoOperacion> {
    const resultado = resultadoOperacion(operacion);
    await this.d.publicador.publicarOperacion(resultado);
    return resultado;
  }
}
