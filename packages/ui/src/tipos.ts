import type { RolParte } from "@gobernanza/sdk";

/** Rol de gobernanza del usuario: el claim `app_metadata.gobernanza_role` del JWT de Supabase (ADR 0004). */
export type RolGobernanza = "ADMIN" | "ARRENDADOR" | "ARRENDATARIO" | "AUDITOR";

/** Usuario con sesión en la plataforma anfitriona. */
export interface UsuarioGobernanza {
  /** `sub` del JWT de Supabase; es el `externalUserId` de sus participaciones. */
  readonly id: string;
  readonly rol: RolGobernanza | null;
  /** Nombre o correo para mostrar; nunca viaja a la API. */
  readonly nombre?: string;
}

/** Usuario que se puede invitar a un expediente; lo resuelve la plataforma anfitriona. */
export interface EntradaDirectorio {
  readonly id: string;
  readonly etiqueta: string;
  readonly rolSugerido?: RolParte;
}

export interface ConfiguracionApi {
  /** URL base de la API del módulo o del API Gateway, por ejemplo `https://gateway.bemani.ec` o `/api`. */
  readonly baseUrl: string;
  /** Devuelve el JWT vigente de Supabase; se llama antes de cada petición. */
  readonly obtenerToken: () => string | Promise<string>;
  /** `fetch` propio: pruebas, trazas o el simulador de la consola de demostración. */
  readonly fetch?: (peticion: Request) => Promise<Response>;
}

export interface ConfiguracionGobernanza {
  readonly api: ConfiguracionApi;
  readonly usuario: UsuarioGobernanza;
  /** Explorador de bloques (Blockscout) para enlazar transacciones y direcciones. */
  readonly exploradorUrl?: string;
  /** Búsqueda de usuarios para invitar partes; sin ella, el id de Supabase se escribe a mano. */
  readonly directorio?: (texto: string) => Promise<readonly EntradaDirectorio[]>;
  /** Milisegundos entre consultas mientras una operación asíncrona (IA u oráculo) sigue en curso. */
  readonly intervaloSeguimientoMs?: number;
  /**
   * Módulo de pagos (ADR 0030). Apagado por omisión: la cadena es solo el registro del contrato aprobado y la
   * interfaz no muestra depósito, día de pago ni vencimientos.
   */
  readonly pagosHabilitados?: boolean;
}
