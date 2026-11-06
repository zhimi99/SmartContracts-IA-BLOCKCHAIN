// Módulo React del módulo de gobernanza para la plataforma BEMANI. Ver README.md para montarlo.
export {
  EstadoContratoInsignia,
  EstadoDocumentoInsignia,
  EstadoExpedienteInsignia,
  EstadoPagoInsignia,
} from "./componentes/estados";
export { LineaContrato } from "./componentes/LineaContrato";
export { QrHuella } from "./componentes/QrHuella";
export { ResultadoIa } from "./componentes/ResultadoIa";
export { type PropiedadesProveedor, ProveedorGobernanza, useGobernanza } from "./contexto";
export * from "./datos/consultas";
export { mensajeDeError } from "./datos/errores";
export * from "./formato";
export { ModuloGobernanza, type PropiedadesModulo } from "./ModuloGobernanza";
export { crearRutas, ProveedorRutas, type Rutas, useRutas } from "./rutas";
export type * from "./tipos";
export { Auditoria } from "./vistas/Auditoria";
export { Bandeja } from "./vistas/Bandeja";
export { DetalleContrato } from "./vistas/DetalleContrato";
export { DetalleExpediente } from "./vistas/DetalleExpediente";
export { Verificacion } from "./vistas/Verificacion";
