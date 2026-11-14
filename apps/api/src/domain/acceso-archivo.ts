import { Prohibido } from "./errores.js";
import type { Documento, Expediente, Inmueble, Postulacion } from "./modelos.js";
import { esUsuario, type Principal } from "./principal.js";

/**
 * Quién ve el archivo original de un documento (ADR 0029). El archivo tiene datos personales en claro, así que la
 * regla es más estrecha que la de lectura del expediente: el auditor ve las huellas y la bitácora, nunca el archivo.
 *
 * - ADMINISTRADOR: verifica a mano lo que la IA no confirmó (ADR 0015).
 * - TITULAR: la parte que lo subió.
 * - ARRENDADOR_EXPEDIENTE: el arrendador del expediente ve los documentos de su arrendatario.
 * - ARRENDADOR_INMUEBLE: el dueño o encargado del inmueble ve los documentos de quien postula, mientras la
 *   postulación siga viva (enviada o aceptada). Al rechazarla o retirarla pierde el acceso.
 */
export type MotivoAccesoArchivo =
  | "ADMINISTRADOR"
  | "TITULAR"
  | "ARRENDADOR_EXPEDIENTE"
  | "ARRENDADOR_INMUEBLE";

export interface ContextoArchivo {
  readonly expediente: Expediente;
  readonly documento: Documento;
  /** La postulación que abrió el expediente, si la hay, con su inmueble. */
  readonly postulacion?: { readonly postulacion: Postulacion; readonly inmueble: Inmueble } | null;
}

export function autorizarVerArchivo(c: ContextoArchivo, principal: Principal): MotivoAccesoArchivo {
  if (esUsuario(principal, "ADMIN")) return "ADMINISTRADOR";
  if (principal.tipo !== "usuario") {
    throw new Prohibido("Una cuenta de servicio no descarga archivos de documentos");
  }
  const titular = c.expediente.partes.find((p) => p.id === c.documento.parteId);
  if (titular?.externalUserId === principal.id) return "TITULAR";
  if (titular?.rol === "ARRENDATARIO") {
    const arrendadorDelExpediente = c.expediente.partes.some(
      (p) => p.rol === "ARRENDADOR" && p.externalUserId === principal.id,
    );
    if (arrendadorDelExpediente) return "ARRENDADOR_EXPEDIENTE";
    const p = c.postulacion;
    if (
      p &&
      p.inmueble.arrendadorId === principal.id &&
      p.postulacion.postulanteId === titular.externalUserId &&
      (p.postulacion.estado === "ENVIADA" || p.postulacion.estado === "ACEPTADA")
    ) {
      return "ARRENDADOR_INMUEBLE";
    }
  }
  throw new Prohibido(
    "Solo el titular, el arrendador del expediente o del inmueble postulado y el administrador ven el archivo",
  );
}
