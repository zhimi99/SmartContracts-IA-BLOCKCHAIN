import type {
  CalidadArrendador,
  ComponentePuntaje,
  Dinero,
  EstadoContrato,
  EstadoDocumento,
  EstadoExpediente,
  EstadoInmueble,
  EstadoPostulacion,
  MotivoTerminacion,
  Pago,
  PuntajeBemani,
  RolParte,
  TipoDocumento,
  TipoInmueble,
} from "@gobernanza/sdk";
import type { RolGobernanza } from "./tipos";

/** Etiquetas en español de los enumerados del contrato de la API. */
export const TIPOS_DOCUMENTO: Readonly<Record<TipoDocumento, string>> = {
  CEDULA: "Cédula de identidad",
  CONTRATO_ARRIENDO: "Contrato de arriendo",
  ROL_DE_PAGOS: "Rol de pagos",
  CERTIFICADO_PROPIEDAD: "Certificado de propiedad",
  PLANILLA_SERVICIOS: "Planilla de servicios",
};

export const ROLES_PARTE: Readonly<Record<RolParte, string>> = {
  ARRENDADOR: "Arrendador",
  ARRENDATARIO: "Arrendatario",
  GARANTE: "Garante",
};

export const ROLES_GOBERNANZA: Readonly<Record<RolGobernanza, string>> = {
  ADMIN: "Administrador",
  ARRENDADOR: "Arrendador",
  ARRENDATARIO: "Arrendatario",
  AUDITOR: "Auditor",
};

export const ESTADOS_EXPEDIENTE: Readonly<Record<EstadoExpediente, string>> = {
  ABIERTO: "Abierto",
  EN_VALIDACION: "En validación",
  APROBADO: "Aprobado",
  RECHAZADO: "Rechazado",
  CONTRATADO: "Contratado",
  CERRADO: "Cerrado",
};

export const ESTADOS_DOCUMENTO: Readonly<Record<EstadoDocumento, string>> = {
  RECIBIDO: "Recibido",
  PROCESANDO: "Validando con IA",
  APROBADO: "Aprobado por IA",
  REVISION_HUMANA: "En revisión humana",
  RECHAZADO: "Rechazado",
  ATESTADO: "Atestado on-chain",
  REVOCADO: "Revocado",
};

export const ESTADOS_CONTRATO: Readonly<Record<EstadoContrato, string>> = {
  BORRADOR: "Borrador",
  VALIDADO: "Validado on-chain",
  FIRMADO: "Firmado",
  ACTIVO: "Activo",
  EN_MORA: "En mora",
  TERMINADO: "Terminado",
};

export const ESTADOS_PAGO: Readonly<Record<Pago["estado"], string>> = {
  PENDIENTE_APROBACION: "Espera aprobación",
  PENDIENTE_ONCHAIN: "Registrándose on-chain",
  REGISTRADO: "Registrado on-chain",
  RECHAZADO: "Rechazado",
};

export const MOTIVOS_TERMINACION: Readonly<Record<MotivoTerminacion, string>> = {
  FIN_DE_PLAZO: "Fin de plazo",
  MUTUO_ACUERDO: "Mutuo acuerdo",
  INCUMPLIMIENTO: "Incumplimiento",
};

export const TIPOS_SOLICITUD = {
  PAGO: "Pago mensual",
  PAGO_MULTA: "Pago de multas",
  TERMINACION: "Terminación",
};

const fechaHora = new Intl.DateTimeFormat("es-EC", { dateStyle: "medium", timeStyle: "short" });
const soloFecha = new Intl.DateTimeFormat("es-EC", { dateStyle: "medium", timeZone: "UTC" });
const moneda = new Intl.NumberFormat("es-EC", { style: "currency", currency: "USD" });

export function formatearFechaHora(iso: string | undefined | null): string {
  if (!iso) return "—";
  const fecha = new Date(iso);
  return Number.isNaN(fecha.getTime()) ? iso : fechaHora.format(fecha);
}

/** Fechas `AAAA-MM-DD` del contrato: son días civiles, sin zona horaria. */
export function formatearFecha(dia: string | undefined | null): string {
  if (!dia) return "—";
  const fecha = new Date(`${dia.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(fecha.getTime()) ? dia : soloFecha.format(fecha);
}

export function formatearDinero(dinero: Dinero | undefined | null): string {
  if (!dinero) return "—";
  return moneda.format(Number(dinero.monto));
}

/** `0x1234…abcd`: suficiente para reconocer un hash sin ocupar la fila. */
export function acortar(valor: string | undefined | null, inicio = 6, fin = 4): string {
  if (!valor) return "—";
  return valor.length <= inicio + fin + 1 ? valor : `${valor.slice(0, inicio)}…${valor.slice(-fin)}`;
}

export function porcentaje(valor: number): string {
  return `${Math.round(valor * 100)} %`;
}

/** Fecha de hoy `AAAA-MM-DD` en la zona del navegador, para los formularios de pagos y depósitos. */
export function hoy(ahora = new Date()): string {
  const local = new Date(ahora.getTime() - ahora.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

/** Un decimal con hasta 2 cifras, como exige `Dinero.monto`. */
export function esMonto(texto: string): boolean {
  return /^\d+(\.\d{1,2})?$/.test(texto.trim());
}

// --- Catálogo y postulaciones (ADR 0028) --------------------------------------------------------------------

export const TIPOS_INMUEBLE: Readonly<Record<TipoInmueble, string>> = {
  DEPARTAMENTO: "Departamento",
  CASA: "Casa",
  SUITE: "Suite",
};

export const CALIDADES_ARRENDADOR: Readonly<Record<CalidadArrendador, string>> = {
  PROPIETARIO: "Propietario",
  INMOBILIARIA: "Inmobiliaria",
  ENCARGADO: "Encargado",
};

export const ESTADOS_INMUEBLE: Readonly<Record<EstadoInmueble, string>> = {
  PUBLICADO: "Publicado",
  PAUSADO: "Pausado",
  RESERVADO: "Reservado",
};

export const ESTADOS_POSTULACION: Readonly<Record<EstadoPostulacion, string>> = {
  ENVIADA: "En evaluación",
  ACEPTADA: "Aceptada",
  RECHAZADA: "No seleccionada",
  RETIRADA: "Retirada",
};

export const NIVELES_PUNTAJE: Readonly<Record<PuntajeBemani["nivel"], string>> = {
  ALTO: "Recomendado",
  MEDIO: "Con condiciones",
  BAJO: "No recomendado",
};

export const VERIFICACIONES: Readonly<Record<PuntajeBemani["verificacion"], string>> = {
  OBSERVADA: "Documento observado",
  REQUIERE_REVISION: "Espera verificación manual",
  PENDIENTE: "Sin documentos",
  EN_CURSO: "Verificación en curso",
  COMPLETA: "Documentos verificados",
};

export const COMPONENTES_PUNTAJE: Readonly<Record<ComponentePuntaje["clave"], string>> = {
  documentos: "Documentos verificados",
  capacidad: "Capacidad de pago",
  historial: "Historial en BEMANI",
  confianzaIa: "Confianza de la IA",
  ajuste: "Ajuste al inmueble",
};
