/**
 * Errores del dominio. La capa HTTP los traduce a RFC 9457 por su clase, así que el dominio no conoce los
 * códigos HTTP.
 */
export abstract class ErrorDominio extends Error {}

/** El recurso no existe, o el principal no puede saber que existe. */
export class NoEncontrado extends ErrorDominio {
  override readonly name = "NoEncontrado";
}

/** Sin credenciales válidas. */
export class NoAutenticado extends ErrorDominio {
  override readonly name = "NoAutenticado";
}

/** El principal está autenticado pero su rol o su relación con el recurso no le permiten la acción. */
export class Prohibido extends ErrorDominio {
  override readonly name = "Prohibido";
}

/** La acción no corresponde al estado actual del recurso. */
export class Conflicto extends ErrorDominio {
  override readonly name = "Conflicto";
}

/** La petición cumple el contrato pero viola una regla del dominio. */
export class SolicitudInvalida extends ErrorDominio {
  override readonly name = "SolicitudInvalida";
}

export class ArchivoDemasiadoGrande extends ErrorDominio {
  override readonly name = "ArchivoDemasiadoGrande";
}

export class TipoDeArchivoNoSoportado extends ErrorDominio {
  override readonly name = "TipoDeArchivoNoSoportado";
}

/** El IDP no puede procesar el documento (formato o contenido): reintentar no cambia el resultado. */
export class DocumentoNoProcesable extends ErrorDominio {
  override readonly name = "DocumentoNoProcesable";
}
