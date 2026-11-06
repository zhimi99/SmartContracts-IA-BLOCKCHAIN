import { ErrorApi } from "@gobernanza/sdk";

/** Mensaje para la persona usuaria a partir del problema RFC 9457 de la API. */
export function mensajeDeError(error: unknown): string {
  if (error instanceof ErrorApi) {
    if (error.status === 401) return "La sesión venció o no es válida. Inicie sesión de nuevo.";
    if (error.status === 403) return error.detalle ?? "Su rol no permite esta acción.";
    if (error.status === 429) {
      const espera = error.reintentarEnSegundos;
      return `Demasiadas peticiones. Reintente${espera === undefined ? " en unos segundos" : ` en ${espera} s`}.`;
    }
    const detalle = [error.detalle, ...error.errores].filter(Boolean).join(" · ");
    return detalle ? `${error.titulo}: ${detalle}` : error.titulo;
  }
  if (error instanceof TypeError)
    return "No se pudo contactar a la API del módulo. Revise que la pila esté en marcha.";
  return error instanceof Error ? error.message : "Error inesperado";
}
