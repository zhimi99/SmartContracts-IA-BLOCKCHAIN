import type {
  Contrato,
  Documento,
  EventoAuditoria,
  Expediente,
  Pago,
  SolicitudContrato,
  Validacion,
} from "@gobernanza/sdk";
import type { RolGobernanza } from "@gobernanza/ui";

/**
 * Estado del simulador de la API: una copia en memoria, solo para presentaciones y pruebas e2e sin la pila. No
 * reemplaza a la API ni a sus reglas; reproduce el contrato de `openapi.yaml` con datos sintéticos.
 */
export interface UsuarioSimulado {
  readonly id: string;
  readonly rol: RolGobernanza;
  readonly correo: string;
}

export const USUARIOS_SIMULADOS: readonly UsuarioSimulado[] = [
  { id: "a0000000-0000-4000-8000-000000000001", rol: "ADMIN", correo: "admin@bemani.local" },
  { id: "a0000000-0000-4000-8000-000000000002", rol: "ARRENDADOR", correo: "arrendador@bemani.local" },
  { id: "a0000000-0000-4000-8000-000000000003", rol: "ARRENDATARIO", correo: "arrendatario@bemani.local" },
  { id: "a0000000-0000-4000-8000-000000000004", rol: "AUDITOR", correo: "auditor@bemani.local" },
];

export interface ExpedienteSimulado extends Omit<Expediente, "documentos" | "contratoId"> {
  creadoPor: string;
  creadoEn: string;
  actualizadoEn: string;
}

export interface DocumentoSimulado extends Documento {
  expedienteId: string;
  parteId: string;
  nombreArchivo: string;
}

export interface ContratoSimulado extends Contrato {
  solicitudesPendientes: SolicitudContrato[];
}

export interface PagoSimulado extends Pago {
  contratoId: string;
}

export interface EstadoSimulador {
  expedientes: ExpedienteSimulado[];
  documentos: DocumentoSimulado[];
  validaciones: Validacion[];
  contratos: ContratoSimulado[];
  pagos: PagoSimulado[];
  bitacora: Array<EventoAuditoria & { secuencia: number }>;
  /** Pasos asíncronos pendientes de la IA y del oráculo simulados. */
  tareas: Tarea[];
  /** Solicitudes de terminación y pagos de multa que esperan al administrador. */
  pendientes: Array<{ id: string; contratoId: string; tipo: "PAGO_MULTA" | "TERMINACION"; datos: unknown }>;
}

export interface Tarea {
  readonly id: string;
  readonly accion:
    | "documento.procesar"
    | "documento.validar"
    | "documento.atestar"
    | "documento.revocar"
    | "contrato.validar"
    | "contrato.firmar"
    | "contrato.activar"
    | "pago.registrar"
    | "multa.aplicar"
    | "contrato.terminar";
  readonly datos: Record<string, unknown>;
  /** Milisegundos desde la época Unix en que se ejecuta. */
  readonly en: number;
}

export const estadoVacio = (): EstadoSimulador => ({
  tareas: [],
  expedientes: [],
  documentos: [],
  validaciones: [],
  contratos: [],
  pagos: [],
  bitacora: [],
  pendientes: [],
});
