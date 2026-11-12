import { Conflicto, Prohibido, SolicitudInvalida } from "./errores.js";
import type { EstadoInmueble, Fecha, Inmueble, Postulacion } from "./modelos.js";
import { esUsuario, type Principal } from "./principal.js";

/**
 * Reglas del catálogo de inmuebles y de las postulaciones (ADR 0028). El arrendador publica; el arrendatario
 * navega y postula; el arrendador decide con el puntaje BEMANI como apoyo; el administrador supervisa todo y
 * verifica a mano los documentos que la IA no confirma (ADR 0015).
 */

/** Publican inmuebles los arrendadores: dueños, inmobiliarias o encargados. */
export function autorizarPublicacion(principal: Principal): void {
  if (esUsuario(principal, "ARRENDADOR")) return;
  throw new Prohibido("Solo un arrendador puede publicar inmuebles");
}

export function esArrendadorDe(inmueble: Inmueble, principal: Principal): boolean {
  return principal.tipo === "usuario" && inmueble.arrendadorId === principal.id;
}

const supervisa = (principal: Principal) => esUsuario(principal, "ADMIN", "AUDITOR");

/** El catálogo muestra los inmuebles publicados; su arrendador y la supervisión ven también los demás. */
export function autorizarLecturaInmueble(inmueble: Inmueble, principal: Principal): void {
  if (inmueble.estado === "PUBLICADO" || supervisa(principal) || esArrendadorDe(inmueble, principal)) return;
  throw new Prohibido("El inmueble no está publicado");
}

/** Qué inmuebles ve quien consulta el catálogo. */
export type AlcanceCatalogo =
  | { readonly tipo: "publicados" }
  | { readonly tipo: "todos" }
  | { readonly tipo: "delArrendador"; readonly arrendadorId: string };

export function alcanceDeCatalogo(principal: Principal, propios: boolean): AlcanceCatalogo {
  if (propios) {
    if (principal.tipo !== "usuario") throw new SolicitudInvalida("propios exige la sesión de un usuario");
    return { tipo: "delArrendador", arrendadorId: principal.id };
  }
  return supervisa(principal) ? { tipo: "todos" } : { tipo: "publicados" };
}

/** El arrendador pausa o vuelve a publicar su inmueble; uno reservado ya no cambia por esta vía. */
export function validarCambioDeEstado(inmueble: Inmueble, principal: Principal, nuevo: EstadoInmueble): void {
  if (!esArrendadorDe(inmueble, principal) && !esUsuario(principal, "ADMIN")) {
    throw new Prohibido("Solo el arrendador del inmueble o un administrador cambian su estado");
  }
  if (nuevo === "RESERVADO") throw new SolicitudInvalida("Un inmueble se reserva al aceptar una postulación");
  if (inmueble.estado === "RESERVADO") {
    throw new Conflicto("El inmueble está reservado para un postulante aceptado");
  }
}

/** Valida los datos de publicación que el contrato no alcanza a expresar. */
export function validarPublicacion(datos: {
  readonly canon: bigint;
  readonly deposito: bigint;
  readonly disponibleDesde: Fecha;
}): void {
  if (datos.canon <= 0n) throw new SolicitudInvalida("El canon mensual debe ser mayor que cero");
  if (datos.deposito < 0n) throw new SolicitudInvalida("El depósito no puede ser negativo");
  if (Number.isNaN(Date.parse(`${datos.disponibleDesde}T00:00:00Z`))) {
    throw new SolicitudInvalida("disponibleDesde no es una fecha válida");
  }
}

// --- Postulaciones -------------------------------------------------------------------------------------------

/** Postula un arrendatario a un inmueble publicado que no es suyo, una vez mientras su postulación siga viva. */
export function autorizarPostulacion(
  inmueble: Inmueble,
  principal: Principal,
  previas: readonly Postulacion[],
): void {
  if (!esUsuario(principal, "ARRENDATARIO")) throw new Prohibido("Solo un arrendatario puede postular");
  if (esArrendadorDe(inmueble, principal)) throw new Prohibido("No puede postular a su propio inmueble");
  if (inmueble.estado !== "PUBLICADO") throw new Conflicto("El inmueble no recibe postulaciones");
  if (previas.some((p) => p.postulanteId === principal.id && estaViva(p))) {
    throw new Conflicto("Ya tiene una postulación vigente para este inmueble");
  }
}

export const estaViva = (p: Postulacion) => p.estado === "ENVIADA" || p.estado === "ACEPTADA";

/** Ven la postulación el postulante, el arrendador del inmueble, el administrador y el auditor. */
export function autorizarLecturaPostulacion(
  postulacion: Postulacion,
  inmueble: Inmueble,
  principal: Principal,
): void {
  if (supervisa(principal) || esArrendadorDe(inmueble, principal)) return;
  if (principal.tipo === "usuario" && postulacion.postulanteId === principal.id) return;
  throw new Prohibido("No participa en esta postulación");
}

/** Qué postulaciones ve quien las lista. */
export type AlcancePostulaciones =
  | { readonly tipo: "todas" }
  | { readonly tipo: "delPostulante"; readonly postulanteId: string }
  | { readonly tipo: "delArrendador"; readonly arrendadorId: string };

export function alcanceDePostulaciones(principal: Principal): AlcancePostulaciones {
  if (supervisa(principal)) return { tipo: "todas" };
  if (esUsuario(principal, "ARRENDADOR")) return { tipo: "delArrendador", arrendadorId: principal.id };
  if (principal.tipo === "usuario") return { tipo: "delPostulante", postulanteId: principal.id };
  throw new Prohibido("Las postulaciones se consultan con la sesión de un usuario");
}

/**
 * Acepta o rechaza el arrendador del inmueble (o un administrador). Solo se acepta con los documentos
 * obligatorios del postulante verificados, por la IA o por la revisión humana: el puntaje apoya la decisión
 * pero no la reemplaza.
 */
export function autorizarDecision(
  postulacion: Postulacion,
  inmueble: Inmueble,
  principal: Principal,
  decision: "ACEPTADA" | "RECHAZADA",
  documentosVerificados: boolean,
): void {
  if (!esArrendadorDe(inmueble, principal) && !esUsuario(principal, "ADMIN")) {
    throw new Prohibido("Solo el arrendador del inmueble o un administrador deciden la postulación");
  }
  if (postulacion.estado !== "ENVIADA") throw new Conflicto(`La postulación ya está ${postulacion.estado}`);
  if (decision === "ACEPTADA") {
    if (inmueble.estado === "RESERVADO") throw new Conflicto("El inmueble ya tiene un postulante aceptado");
    if (!documentosVerificados) {
      throw new Conflicto(
        "Los documentos obligatorios del postulante todavía no están verificados por la IA o por un administrador",
      );
    }
  }
}

/** Retira el propio postulante mientras su postulación espera la decisión. */
export function autorizarRetiro(postulacion: Postulacion, principal: Principal): void {
  if (principal.tipo !== "usuario" || postulacion.postulanteId !== principal.id) {
    throw new Prohibido("Solo el postulante retira su postulación");
  }
  if (postulacion.estado !== "ENVIADA") throw new Conflicto(`La postulación ya está ${postulacion.estado}`);
}
