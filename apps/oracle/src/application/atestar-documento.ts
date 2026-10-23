import { ConfirmacionPendiente, FirmaInvalida, SimulacionRevertida } from "../domain/errores.js";
import {
  type Atestacion,
  type AtestacionConfirmada,
  type AtestacionPendiente,
  type AtestacionRechazada,
  desenlace,
  type Rechazo,
  type ResultadoAtestacion,
  type SolicitudAtestacion,
} from "../domain/modelos.js";
import type { PoliticaOraculo } from "../domain/politica.js";
import type {
  Ledger,
  PublicadorResultados,
  Reloj,
  RepositorioAtestaciones,
  VerificadorFirma,
} from "../domain/puertos.js";

export interface DependenciasAtestar {
  readonly verificador: VerificadorFirma;
  readonly politica: PoliticaOraculo;
  readonly ledger: Ledger;
  readonly repositorio: RepositorioAtestaciones;
  readonly publicador: PublicadorResultados;
  readonly reloj: Reloj;
}

/**
 * Atesta en EAS un documento aprobado por el motor IDP, una sola vez por `documentoId` (ADR 0014).
 *
 * La transacción se firma y se persiste antes de difundirla. Si el proceso cae a mitad de camino, el
 * reintento del trabajo difunde la misma transacción en lugar de crear una atestación duplicada. Los
 * errores transitorios (RPC caído, transacción sin minar) se propagan para que la cola reintente.
 */
export class AtestarDocumento {
  constructor(private readonly d: DependenciasAtestar) {}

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
    if (previa && previa.estado !== "PENDIENTE") return this.publicar(previa);

    const pendiente = previa ?? (await this.registrar(solicitud));
    if (pendiente.estado === "RECHAZADA") return this.publicar(pendiente);
    return this.confirmar(pendiente, solicitud);
  }

  private async registrar(
    solicitud: SolicitudAtestacion,
  ): Promise<AtestacionPendiente | AtestacionRechazada> {
    const rechazo = await this.evaluar(solicitud);
    if (rechazo) return this.guardar(this.rechazada(solicitud, rechazo));

    try {
      const transaccion = await this.d.ledger.prepararAtestacion({
        receptor: solicitud.receptor,
        resultado: solicitud.resultado,
        vencimiento: this.d.politica.vencimiento(solicitud),
      });
      const ahora = this.d.reloj.ahora();
      return this.guardar({
        estado: "PENDIENTE",
        documentoId: solicitud.documentoId,
        docHash: solicitud.resultado.docHash,
        receptor: solicitud.receptor,
        ...transaccion,
        creadaEn: ahora,
        actualizadaEn: ahora,
      });
    } catch (error) {
      if (!(error instanceof SimulacionRevertida)) throw error;
      return this.guardar(
        this.rechazada(solicitud, { motivo: "TRANSACCION_REVERTIDA", detalle: error.message }),
      );
    }
  }

  private async evaluar(solicitud: SolicitudAtestacion): Promise<Rechazo | null> {
    try {
      const firmante = await this.d.verificador.recuperarFirmante(solicitud.resultado, solicitud.firma);
      return this.d.politica.evaluar(solicitud, firmante, this.d.reloj.ahora());
    } catch (error) {
      if (error instanceof FirmaInvalida) return { motivo: "FIRMA_INVALIDA", detalle: error.message };
      throw error;
    }
  }

  private async confirmar(
    pendiente: AtestacionPendiente,
    solicitud: SolicitudAtestacion,
  ): Promise<ResultadoAtestacion> {
    let actual = pendiente;
    if ((await this.d.ledger.difundir(actual.transaccionFirmada)) === "NONCE_CONSUMIDO") {
      // El nonce ya se usó: o esta transacción se minó, o la reemplazó otra y hay que firmar una nueva.
      if (!(await this.d.ledger.buscarConfirmacion(actual.txHash))) {
        actual = await this.reemplazar(actual, solicitud);
        await this.d.ledger.difundir(actual.transaccionFirmada);
      }
    }

    const confirmacion = await this.d.ledger.esperarConfirmacion(actual.txHash);
    if (!confirmacion) throw new ConfirmacionPendiente(actual.txHash);

    const ahora = this.d.reloj.ahora();
    const { transaccionFirmada: _, ...base } = actual;
    if (!confirmacion.exitosa || !confirmacion.easUid) {
      return this.publicar(
        await this.guardar({
          ...base,
          estado: "RECHAZADA",
          motivo: "TRANSACCION_REVERTIDA",
          detalle: `La transacción ${actual.txHash} revirtió en el bloque ${confirmacion.bloque}`,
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
  ): Promise<AtestacionPendiente> {
    const transaccion = await this.d.ledger.prepararAtestacion({
      receptor: pendiente.receptor,
      resultado: solicitud.resultado,
      vencimiento: this.d.politica.vencimiento(solicitud),
    });
    return this.guardar({ ...pendiente, ...transaccion, actualizadaEn: this.d.reloj.ahora() });
  }

  private rechazada(solicitud: SolicitudAtestacion, rechazo: Rechazo): AtestacionRechazada {
    const ahora = this.d.reloj.ahora();
    return {
      estado: "RECHAZADA",
      documentoId: solicitud.documentoId,
      docHash: solicitud.resultado.docHash,
      receptor: solicitud.receptor,
      ...rechazo,
      creadaEn: ahora,
      actualizadaEn: ahora,
    };
  }

  private async guardar<T extends Atestacion>(atestacion: T): Promise<T> {
    await this.d.repositorio.guardar(atestacion);
    return atestacion;
  }

  private async publicar(
    atestacion: AtestacionConfirmada | AtestacionRechazada,
  ): Promise<ResultadoAtestacion> {
    const resultado = desenlace(atestacion);
    await this.d.publicador.publicar(resultado);
    return resultado;
  }
}
