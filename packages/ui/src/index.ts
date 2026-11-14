// Módulo React del módulo de gobernanza para la plataforma BEMANI. Ver README.md para montarlo.
export {
  EstadoContratoInsignia,
  EstadoDocumentoInsignia,
  EstadoExpedienteInsignia,
  EstadoPagoInsignia,
} from "./componentes/estados";
export { LineaContrato } from "./componentes/LineaContrato";
export {
  AvisoDecisionHumana,
  DesglosePuntaje,
  EstadoInmuebleInsignia,
  EstadoPostulacionInsignia,
  IndicadorPuntaje,
  Sugerencias,
} from "./componentes/Puntaje";
export { QrHuella } from "./componentes/QrHuella";
export { ResultadoIa } from "./componentes/ResultadoIa";
export { BotonVerDocumento, VistaArchivo } from "./componentes/VisorDocumento";
export { type PropiedadesProveedor, ProveedorGobernanza, useGobernanza } from "./contexto";
export * from "./datos/consultas";
export { mensajeDeError } from "./datos/errores";
export * from "./formato";
export { ModuloGobernanza, type PropiedadesModulo } from "./ModuloGobernanza";
export { crearRutas, ProveedorRutas, type Rutas, useRutas } from "./rutas";
export type * from "./tipos";
export { Auditoria } from "./vistas/Auditoria";
export { Bandeja } from "./vistas/Bandeja";
export { Catalogo } from "./vistas/Catalogo";
export { DetalleContrato } from "./vistas/DetalleContrato";
export { DetalleExpediente } from "./vistas/DetalleExpediente";
export { DetalleInmueble } from "./vistas/DetalleInmueble";
export { DetallePostulacion } from "./vistas/DetallePostulacion";
export { Postulaciones } from "./vistas/Postulaciones";
export { Verificacion } from "./vistas/Verificacion";
export { VerificacionManual } from "./vistas/VerificacionManual";
