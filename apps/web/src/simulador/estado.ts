import type {
  Contrato,
  Documento,
  EventoAuditoria,
  Expediente,
  Inmueble,
  Pago,
  Postulacion,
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

/**
 * Personas sintéticas que publican o postulan en el catálogo sembrado; no inician sesión. Sus nombres son
 * inventados y no corresponden a nadie.
 */
export const PERSONAS_SINTETICAS = {
  inmobiliaria: "c0000000-0000-4000-8000-000000000001",
  encargado: "c0000000-0000-4000-8000-000000000002",
  propietaria: "c0000000-0000-4000-8000-000000000003",
  maria: "c0000000-0000-4000-8000-000000000011",
  jorge: "c0000000-0000-4000-8000-000000000012",
  kevin: "c0000000-0000-4000-8000-000000000013",
  daniela: "c0000000-0000-4000-8000-000000000014",
} as const;

/** Inmueble del catálogo: lo calculado por consulta (`propio`, conteos) se arma al responder. */
export interface InmuebleSimulado extends Omit<Inmueble, "propio" | "postulaciones" | "miPostulacionId"> {
  arrendadorId: string;
}

/** Postulación con sus datos declarados; el puntaje y los documentos se calculan al responder. */
export interface PostulacionSimulada
  extends Omit<Postulacion, "puntaje" | "documentos" | "inmueble" | "nombrePostulante" | "ingresoMensual"> {
  nombrePostulante: string;
  ingresoMensual: { monto: string; moneda: "USD" };
}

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

/** `pagosHabilitados` no se guarda: lo decide la configuración del simulador al responder (ADR 0030). */
export interface ContratoSimulado extends Omit<Contrato, "pagosHabilitados"> {
  solicitudesPendientes: SolicitudContrato[];
}

export interface PagoSimulado extends Pago {
  contratoId: string;
}

export interface EstadoSimulador {
  inmuebles: InmuebleSimulado[];
  postulaciones: PostulacionSimulada[];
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
  inmuebles: [],
  postulaciones: [],
  tareas: [],
  expedientes: [],
  documentos: [],
  validaciones: [],
  contratos: [],
  pagos: [],
  bitacora: [],
  pendientes: [],
});
