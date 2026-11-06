import type { components } from "./generado/api.js";

/** Esquemas de `openapi.yaml` con su nombre del dominio. */
type Esquemas = components["schemas"];

export type Problema = Esquemas["Problem"];
export type ErrorOauth = Esquemas["ErrorOauth"];
export type Dinero = Esquemas["Dinero"];
export type TipoDocumento = Esquemas["TipoDocumento"];
export type RolParte = Esquemas["RolParte"];
export type EstadoExpediente = Esquemas["EstadoExpediente"];
export type EstadoDocumento = Esquemas["EstadoDocumento"];
export type EstadoContrato = Esquemas["EstadoContrato"];
export type TipoEvento = Esquemas["TipoEvento"];
export type CrearExpediente = Esquemas["CrearExpediente"];
export type AgregarParte = Esquemas["AgregarParte"];
export type Parte = Esquemas["Parte"];
export type Expediente = Esquemas["Expediente"];
export type ResumenExpediente = Esquemas["ResumenExpediente"];
export type Documento = Esquemas["Documento"];
export type Hallazgo = Esquemas["Hallazgo"];
export type Validacion = Esquemas["Validacion"];
export type DecisionRevision = Esquemas["DecisionRevision"];
export type RevocacionAtestacion = Esquemas["RevocacionAtestacion"];
export type GenerarContrato = Esquemas["GenerarContrato"];
export type Contrato = Esquemas["Contrato"];
export type Vencimiento = Esquemas["Vencimiento"];
export type SolicitudContrato = Esquemas["SolicitudContrato"];
export type DecisionSolicitud = Esquemas["DecisionSolicitud"];
export type Firma = Esquemas["Firma"];
export type RegistrarPago = Esquemas["RegistrarPago"];
export type ConfirmacionDeposito = Esquemas["ConfirmacionDeposito"];
export type RegistrarPagoMulta = Esquemas["RegistrarPagoMulta"];
export type MotivoTerminacion = Esquemas["MotivoTerminacion"];
export type Pago = Esquemas["Pago"];
export type Verificacion = Esquemas["Verificacion"];
export type EventoAuditoria = Esquemas["EventoAuditoria"];
export type EventoWebhook = Esquemas["EventoWebhook"];
