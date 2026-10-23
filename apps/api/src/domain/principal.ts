/** Quién llama a la API: un usuario de la plataforma (JWT de Supabase) o una cuenta de servicio (ADR 0004). */

export type RolGobernanza = "ADMIN" | "ARRENDADOR" | "ARRENDATARIO" | "AUDITOR";

export const ROLES_GOBERNANZA: readonly RolGobernanza[] = ["ADMIN", "ARRENDADOR", "ARRENDATARIO", "AUDITOR"];

export type Scope = "expedientes:write" | "webhooks:write";

export interface Usuario {
  readonly tipo: "usuario";
  /** `sub` del JWT de Supabase. */
  readonly id: string;
  readonly rol: RolGobernanza | null;
  /** El JWT trae `aal2`: inició sesión con un segundo factor. */
  readonly mfa: boolean;
}

export interface CuentaServicio {
  readonly tipo: "servicio";
  readonly id: string;
  readonly scopes: readonly string[];
}

export type Principal = Usuario | CuentaServicio;

/** Identificador del principal en la bitácora y en la idempotencia. */
export function actor(principal: Principal): string {
  return `${principal.tipo}:${principal.id}`;
}

/** Es un usuario con alguno de los roles. Si no lo es, puede seguir siendo un usuario con otro rol. */
export function esUsuario(
  principal: Principal,
  ...roles: RolGobernanza[]
): principal is Usuario & { readonly rol: RolGobernanza } {
  return principal.tipo === "usuario" && principal.rol !== null && roles.includes(principal.rol);
}

export function tieneScope(principal: Principal, scope: Scope): boolean {
  return principal.tipo === "servicio" && principal.scopes.includes(scope);
}
