import type { Hex, TipoDocumento } from "../domain/modelos.js";
import type { Dependencias } from "./dependencias.js";

export interface VerificacionVista {
  readonly valido: boolean;
  readonly tipo?: TipoDocumento;
  readonly atestadoEn?: string;
  readonly easUid?: Hex;
  readonly revocado?: boolean;
}

/**
 * Verificación pública por la huella con sal impresa en el QR (ADR 0018). Solo informa documentos que
 * llegaron a atestarse; de cualquier otro responde `valido: false`, sin revelar si existe.
 */
export class VerificarDocumento {
  constructor(private readonly d: Dependencias) {}

  async ejecutar(huella: Hex): Promise<VerificacionVista> {
    const documento = await this.d.uow.ejecutar((r) =>
      r.documentos.buscarPorHuella(huella.toLowerCase() as Hex),
    );
    const atestacion = documento?.atestacion;
    if (!documento || !atestacion) return { valido: false };
    const revocado = documento.estado === "REVOCADO";
    return {
      valido: !revocado,
      tipo: documento.tipo,
      atestadoEn: atestacion.atestadaEn.toISOString(),
      easUid: atestacion.easUid,
      revocado,
    };
  }
}
