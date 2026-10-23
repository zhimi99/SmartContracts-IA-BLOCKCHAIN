class ErrorIdp(Exception):
    """Base de los errores del motor IDP."""


class DocumentoNoSoportado(ErrorIdp):
    """Formato de archivo no admitido o archivo ilegible."""


class ExtraccionFallida(ErrorIdp):
    """El extractor no devolvió un resultado utilizable (rechazo, límite de tokens, JSON inválido, red)."""
