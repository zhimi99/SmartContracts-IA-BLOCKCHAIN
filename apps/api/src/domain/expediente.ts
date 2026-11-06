import { Conflicto, Prohibido } from "./errores.js";
import type { Documento, EstadoExpediente, Expediente, Parte, RolParte } from "./modelos.js";
import { politica } from "./politica.js";
import { esUsuario, type Principal, tieneScope } from "./principal.js";

/** Estados en los que el expediente todavía acepta partes y documentos. */
const EN_CONSTRUCCION: readonly EstadoExpediente[] = ["ABIERTO", "EN_VALIDACION", "APROBADO"];

export function parteDe(expediente: Expediente, principal: Principal): Parte | undefined {
  if (principal.tipo !== "usuario") return undefined;
  return expediente.partes.find((p) => p.externalUserId === principal.id);
}

/** Matriz de permisos: crean expedientes el administrador, el arrendador y la plataforma. */
export function autorizarCreacion(principal: Principal): void {
  if (esUsuario(principal, "ADMIN", "ARRENDADOR") || tieneScope(principal, "expedientes:write")) return;
  throw new Prohibido("Solo un administrador, un arrendador o la plataforma pueden crear expedientes");
}

/** Leen el expediente sus partes, el administrador, el auditor y quien lo creó. */
export function autorizarLectura(expediente: Expediente, principal: Principal, actorPrincipal: string): void {
  if (esUsuario(principal, "ADMIN", "AUDITOR")) return;
  if (parteDe(expediente, principal) || expediente.creadoPor === actorPrincipal) return;
  throw new Prohibido("No participa en este expediente");
}

/**
 * Qué expedientes ve quien los lista; coincide con `autorizarLectura`: el administrador y el auditor, todos; el
 * resto, aquellos en los que es parte o que creó.
 */
export type AlcanceListado =
  | { readonly tipo: "todos" }
  | { readonly tipo: "propios"; readonly actor: string; readonly usuarioId?: string };

export function alcanceDeListado(principal: Principal, actorPrincipal: string): AlcanceListado {
  if (esUsuario(principal, "ADMIN", "AUDITOR")) return { tipo: "todos" };
  return principal.tipo === "usuario"
    ? { tipo: "propios", actor: actorPrincipal, usuarioId: principal.id }
    : { tipo: "propios", actor: actorPrincipal };
}

/** Agregan partes el administrador, el arrendador del expediente y la plataforma. */
export function autorizarAgregarParte(expediente: Expediente, principal: Principal): void {
  if (esUsuario(principal, "ADMIN") || tieneScope(principal, "expedientes:write")) return;
  if (parteDe(expediente, principal)?.rol === "ARRENDADOR") return;
  throw new Prohibido("Solo el arrendador del expediente o un administrador pueden agregar partes");
}

/**
 * Un expediente tiene a lo sumo un arrendador y un arrendatario, como el `LeaseManager`; los garantes pueden
 * ser varios. Un usuario participa una sola vez.
 */
export function validarNuevaParte(expediente: Expediente, externalUserId: string, rol: RolParte): void {
  exigirEnConstruccion(expediente);
  if (expediente.partes.some((p) => p.externalUserId === externalUserId)) {
    throw new Conflicto("El usuario ya es parte del expediente");
  }
  if (rol !== "GARANTE" && expediente.partes.some((p) => p.rol === rol)) {
    throw new Conflicto(`El expediente ya tiene ${rol.toLowerCase()}`);
  }
}

export function exigirEnConstruccion(expediente: Expediente): void {
  if (!EN_CONSTRUCCION.includes(expediente.estado)) {
    throw new Conflicto(`El expediente está ${expediente.estado} y no admite cambios`);
  }
}

/**
 * Estado que corresponde a los documentos del expediente según su política: APROBADO cuando hay arrendador y
 * arrendatario y todas las partes tienen atestados sus documentos obligatorios. Los estados posteriores
 * (contratado, cerrado) y el rechazo no se recalculan.
 */
export function estadoSegunDocumentos(
  expediente: Expediente,
  documentos: readonly Documento[],
): EstadoExpediente {
  if (!EN_CONSTRUCCION.includes(expediente.estado)) return expediente.estado;
  if (documentos.length === 0) return "ABIERTO";

  const { documentosObligatorios } = politica(expediente.politicaVersion);
  const roles = new Set(expediente.partes.map((p) => p.rol));
  const completo =
    roles.has("ARRENDADOR") &&
    roles.has("ARRENDATARIO") &&
    expediente.partes.every((parte) =>
      documentosObligatorios[parte.rol].every((tipo) =>
        documentos.some((d) => d.parteId === parte.id && d.tipo === tipo && d.estado === "ATESTADO"),
      ),
    );
  return completo ? "APROBADO" : "EN_VALIDACION";
}
