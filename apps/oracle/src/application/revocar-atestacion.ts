import { FirmaInvalida, SimulacionRevertida } from "../domain/errores.js";
import {
  type Atestacion,
  type AtestacionConfirmada,
  type AtestacionRevocada,
  type AtestacionRevocando,
  type Direccion,
  desenlace,
  type Rechazo,
  type ResultadoAtestacion,
  type SolicitudRevocacion,
  type TransaccionPreparada,
} from "../domain/modelos.js";
import type { DependenciasOraculo } from "./dependencias.js";
import { confirmarTransaccion } from "./transaccion.js";

/**
 * Revoca en EAS la atestación de un documento por decisión firmada de un administrador (ADR 0015), con la
 * misma transacción prefirmada e idempotente que la atestación (ADR 0014). Una revocación rechazada no
 * cambia la atestación: se informa a la API y la atestación sigue vigente.
 */
export class RevocarAtestacion {
  constructor(private readonly d: DependenciasOraculo) {}

  async ejecutar(solicitud: SolicitudRevocacion): Promise<ResultadoAtestacion> {
    const atestacion = await this.d.repositorio.buscar(solicitud.documentoId);

    if (atestacion?.estado === "REVOCANDO" && atestacion.easUid === solicitud.easUid) {
      return this.confirmar(atestacion);
    }
    if (atestacion?.estado === "REVOCADA" && atestacion.easUid === solicitud.easUid) {
      return this.publicar(atestacion);
    }
    if (atestacion?.estado !== "CONFIRMADA" || atestacion.easUid !== solicitud.easUid) {
      return this.rechazar(solicitud.documentoId, {
        motivo: "ATESTACION_NO_ENCONTRADA",
        detalle: `El documento no tiene una atestación vigente con easUid ${solicitud.easUid}`,
      });
    }

    const evaluacion = await this.evaluar(solicitud, atestacion);
    if ("motivo" in evaluacion) return this.rechazar(solicitud.documentoId, evaluacion);

    let transaccion: TransaccionPreparada;
    try {
      transaccion = await this.d.ledger.prepararRevocacion(atestacion.easUid);
    } catch (error) {
      if (!(error instanceof SimulacionRevertida)) throw error;
      return this.rechazar(solicitud.documentoId, {
        motivo: "TRANSACCION_REVERTIDA",
        detalle: error.message,
      });
    }
    const revocando: AtestacionRevocando = {
      ...atestacion,
      estado: "REVOCANDO",
      revocacion: { revocador: evaluacion.revocador, motivoHash: solicitud.motivoHash, ...transaccion },
      actualizadaEn: this.d.reloj.ahora(),
    };
    return this.confirmar(await this.guardar(revocando));
  }

  private async evaluar(
    solicitud: SolicitudRevocacion,
    atestacion: AtestacionConfirmada,
  ): Promise<Rechazo | { readonly revocador: Direccion }> {
    let revocador: Direccion;
    try {
      revocador = await this.d.verificador.recuperarRevocador(solicitud);
    } catch (error) {
      if (error instanceof FirmaInvalida) return { motivo: "FIRMA_INVALIDA", detalle: error.message };
      throw error;
    }
    return (
      this.d.politica.evaluarRevocacion(solicitud, revocador, atestacion, this.d.reloj.ahora()) ?? {
        revocador,
      }
    );
  }

  private async confirmar(revocando: AtestacionRevocando): Promise<ResultadoAtestacion> {
    const { transaccion, confirmacion } = await confirmarTransaccion(
      this.d.ledger,
      revocando.revocacion,
      () => this.reemplazar(revocando),
    );

    const ahora = this.d.reloj.ahora();
    const { revocacion, ...vigente } = revocando;
    if (!confirmacion.exitosa || confirmacion.easUid !== revocando.easUid) {
      // La atestación sigue vigente on-chain: se deja como estaba.
      await this.guardar({ ...vigente, estado: "CONFIRMADA", actualizadaEn: ahora });
      return this.rechazar(revocando.documentoId, {
        motivo: "TRANSACCION_REVERTIDA",
        detalle: `La transacción ${transaccion.txHash} revirtió en el bloque ${confirmacion.bloque}`,
      });
    }
    const revocada: AtestacionRevocada = {
      ...vigente,
      estado: "REVOCADA",
      revocacion: {
        revocador: revocacion.revocador,
        motivoHash: revocacion.motivoHash,
        txHash: transaccion.txHash,
        bloque: confirmacion.bloque,
      },
      actualizadaEn: ahora,
    };
    return this.publicar(await this.guardar(revocada));
  }

  private async reemplazar(revocando: AtestacionRevocando): Promise<TransaccionPreparada> {
    const transaccion = await this.d.ledger.prepararRevocacion(revocando.easUid);
    await this.guardar({
      ...revocando,
      revocacion: { ...revocando.revocacion, ...transaccion },
      actualizadaEn: this.d.reloj.ahora(),
    });
    return transaccion;
  }

  private async guardar<T extends Atestacion>(atestacion: T): Promise<T> {
    await this.d.repositorio.guardar(atestacion);
    return atestacion;
  }

  private async publicar(atestacion: AtestacionRevocada): Promise<ResultadoAtestacion> {
    const resultado = desenlace(atestacion);
    await this.d.publicador.publicar(resultado);
    return resultado;
  }

  private async rechazar(documentoId: string, rechazo: Rechazo): Promise<ResultadoAtestacion> {
    const resultado: ResultadoAtestacion = { estado: "REVOCACION_RECHAZADA", documentoId, ...rechazo };
    await this.d.publicador.publicar(resultado);
    return resultado;
  }
}
