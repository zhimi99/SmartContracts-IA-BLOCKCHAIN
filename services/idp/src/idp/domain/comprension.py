"""Lo que los modelos de texto (clasificador de tipo y NER) entienden del texto OCR de un documento."""

from __future__ import annotations

from dataclasses import dataclass

from idp.domain.modelos import TipoDocumento


def _validar(confianza: float) -> None:
    if not 0.0 <= confianza <= 1.0:
        raise ValueError("confianza fuera de [0, 1]")


@dataclass(frozen=True)
class ClasificacionTipo:
    tipo: TipoDocumento
    confianza: float

    def __post_init__(self) -> None:
        _validar(self.confianza)


@dataclass(frozen=True)
class EntidadReconocida:
    campo: str
    """Nombre del campo de `domain/campos.py` (por ejemplo `cedulaArrendatario`)."""
    texto: str
    """Tal como está impreso en el texto OCR, sin normalizar."""
    confianza: float

    def __post_init__(self) -> None:
        _validar(self.confianza)


@dataclass(frozen=True)
class ComprensionTexto:
    clasificacion: ClasificacionTipo
    entidades: tuple[EntidadReconocida, ...] = ()

    def de_campo(self, campo: str, confianza_minima: float = 0.0) -> list[EntidadReconocida]:
        return [e for e in self.entidades if e.campo == campo and e.confianza >= confianza_minima]
