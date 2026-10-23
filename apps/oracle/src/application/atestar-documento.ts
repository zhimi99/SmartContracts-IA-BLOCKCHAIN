import { FirmaInvalida, SimulacionRevertida } from "../domain/errores.js";
import {
  type Atestacion,
  type AtestacionConfirmada,
  type AtestacionPendiente,
  type AtestacionRechazada,
  desenlace,
  type Rechazo,
  type ResultadoAtestacion,
  type Revision,
  type SolicitudAtestacion,
  type TransaccionPreparada,
} from "../domain/modelos.js";
import type { Firmantes } from "../domain/politica.js";
import type { DependenciasOraculo } from "./dependencias.js";
import { confirmarTransaccion } from "./transaccion.js";

type Evaluacion = { readonly rechazo: Rechazo } | { readonly revision?: Revision };

/**
 * Atesta en EAS un documento aprobado por el motor IDP, o por un administrador si estaba en revisión
 * humana, una sola vez por `documentoId` (ADR 0014 y 0015).
 *
 * La transacción se firma y se persiste antes de difundirla. Si el proceso cae a mitad de camino, el
 * reintento del trabajo difunde la misma transacción en lugar de crear una atestación duplicada. Los
 * errores transitorios (RPC caído, transacción sin minar) se propagan para que la cola reintente.
 */
export class AtestarDocumento {
  constructor(private readonly d: DependenciasOraculo) {}

  async ejecutar(solicitud: SolicitudAtestacion): Promise<ResultadoAtestacion> {
    const previa = await this.d.repositorio.buscar(solicitud.documentoId);

    if (previa && previa.docHash.toLowerCase() !== solicitud.resultado.docHash.toLowerCase()) {
      // Otro archivo con el mismo documentoId: no se toca lo ya registrado.
      const resultado: ResultadoAtestacion = {
        estado: "RECHAZADO",
        documentoId: solicitud.documentoId,
        motivo: "CONFLICTO_DE_DOCUMENTO",
        detalle: `El documento ya está registrado con docHash ${previa.docHash}`,
      };
      await this.d.publicador.publicar(resultado);
      return resultado;
    }
    if (previa?.estado === "PENDIENTE") return this.confirmar(previa, solicitud);
    if (previa && previa.estado !== "RECHAZADA") return this.publicar(previa);

    // Sin registro, o con un rechazo que no dejó nada en la cadena: esta solicitud se evalúa (ADR 0015).
    const registrada = await this.registrar(solicitud, previa?.creadaEn);
    if (registrada.estado === "RECHAZADA") return this.publicar(registrada);
    return this.confirmar(registrada, solicitud);
  }

  private async registrar(
    solicitud: SolicitudAtestacion,
    creadaEn?: Date,
  ): Promise<AtestacionPendiente | AtestacionRechazada> {
    const ahora = this.d.reloj.ahora();
    const base = {
      documentoId: solicitud.documentoId,
      docHash: solicitud.resultado.docHash,
      receptor: solicitud.receptor,
      creadaEn: creadaEn ?? ahora,
      actualizadaEn: ahora,
    };
    const evaluacion = await this.evaluar(solicitud);
    if ("rechazo" in evaluacion) return this.guardar({ ...base, estado: "RECHAZADA", ...evaluacion.rechazo });

    try {
      const transaccion = await this.d.ledger.prepararAtestacion({
        receptor: solicitud.receptor,
        resultado: solicitud.resultado,
        vencimiento: this.d.politica.vencimiento(solicitud),
      });
      return this.guardar({
        ...base,
        ...(evaluacion.revision ? { revision: evaluacion.revision } : {}),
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

  /** Verifica las firmas y aplica la política; devuelve el revisor si lo aprobó un administrador. */
  private async evaluar(solicitud: SolicitudAtestacion): Promise<Evaluacion> {
    const { verificador, politica, reloj } = this.d;
    const { decisionAdministrador: decision } = solicitud;
    let firmantes: Firmantes;
    try {
      firmantes = { idp: await verificador.recuperarFirmante(solicitud.resultado, solicitud.firma) };
    } catch (error) {
      if (error instanceof FirmaInvalida)
        return { rechazo: { motivo: "FIRMA_INVALIDA", detalle: error.message } };
      throw error;
    }
    if (decision) {
      try {
        const administrador = await verificador.recuperarRevisor(decision);
        const resultadoDigest = verificador.digestResultado(solicitud.resultado);
        firmantes = { ...firmantes, revision: { administrador, resultadoDigest } };
      } catch (error) {
        if (!(error instanceof FirmaInvalida)) throw error;
        return {
          rechazo: { motivo: "DECISION_INVALIDA", detalle: `Firma del administrador: ${error.message}` },
        };
      }
    }

    const rechazo = politica.evaluar(solicitud, firmantes, reloj.ahora());
    if (rechazo) return { rechazo };
    return decision && firmantes.revision
      ? { revision: { revisor: firmantes.revision.administrador, motivoHash: decision.motivoHash } }
      : {};
  }

  private async confirmar(
    pendiente: AtestacionPendiente,
    solicitud: SolicitudAtestacion,
  ): Promise<ResultadoAtestacion> {
    const { transaccion, confirmacion } = await confirmarTransaccion(this.d.ledger, pendiente, () =>
      this.reemplazar(pendiente, solicitud),
    );

    const ahora = this.d.reloj.ahora();
    const { transaccionFirmada: _, ...base } = { ...pendiente, ...transaccion };
    if (!confirmacion.exitosa || !confirmacion.easUid) {
      return this.publicar(
        await this.guardar({
          ...base,
          estado: "RECHAZADA",
          motivo: "TRANSACCION_REVERTIDA",
          detalle: `La transacción ${transaccion.txHash} revirtió en el bloque ${confirmacion.bloque}`,
          actualizadaEn: ahora,
        }),
      );
    }
    const confirmada: AtestacionConfirmada = {
      ...base,
      estado: "CONFIRMADA",
      easUid: confirmacion.easUid,
      bloque: confirmacion.bloque,
      actualizadaEn: ahora,
    };
    return this.publicar(await this.guardar(confirmada));
  }

  private async reemplazar(
    pendiente: AtestacionPendiente,
    solicitud: SolicitudAtestacion,
  ): Promise<TransaccionPreparada> {
    const transaccion = await this.d.ledger.prepararAtestacion({
      receptor: pendiente.receptor,
      resultado: solicitud.resultado,
      vencimiento: this.d.politica.vencimiento(solicitud),
    });
    return this.guardar({ ...pendiente, ...transaccion, actualizadaEn: this.d.reloj.ahora() });
  }

  private async guardar<T extends Atestacion>(atestacion: T): Promise<T> {
    await this.d.repositorio.guardar(atestacion);
    return atestacion;
  }

  private async publicar(atestacion: Exclude<Atestacion, AtestacionPendiente>): Promise<ResultadoAtestacion> {
    const resultado = desenlace(atestacion);
    await this.d.publicador.publicar(resultado);
    return resultado;
  }
}
