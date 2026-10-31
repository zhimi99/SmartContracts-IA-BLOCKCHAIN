"""Puertos de la arquitectura hexagonal (ADR 0003). Los adaptadores viven en `idp.infrastructure`."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Protocol

from idp.domain.comprension import ClasificacionTipo, EntidadReconocida
from idp.domain.forense import AnalisisForense
from idp.domain.modelos import (
    DocumentoExtraido,
    ImagenDocumento,
    ResultadoFirmado,
    ResultadoValidacion,
    TextoOcr,
    TipoDocumento,
)


class PreprocesadorPort(Protocol):
    def preparar(self, contenido: bytes, media_type: str) -> list[ImagenDocumento]:
        """Convierte el archivo recibido en páginas normalizadas."""
        ...


class OcrPort(Protocol):
    nombre: str

    def reconocer(self, imagen: ImagenDocumento) -> TextoOcr: ...


class ExtractorPort(Protocol):
    """Extrae los campos de un tipo de documento. Implementado por una API de LLM o un modelo local."""

    @property
    def version(self) -> str: ...

    def extraer(
        self,
        tipo: TipoDocumento,
        paginas: Sequence[ImagenDocumento],
        texto_ocr: str | None,
    ) -> DocumentoExtraido: ...


class AnalizadorForensePort(Protocol):
    """Busca huellas de edición en el archivo original, antes de normalizarlo."""

    @property
    def version(self) -> str: ...

    def analizar(self, contenido: bytes, media_type: str) -> AnalisisForense: ...


class ClasificadorTipoPort(Protocol):
    """Predice el tipo de documento a partir del texto OCR."""

    @property
    def version(self) -> str: ...

    def clasificar(self, texto: str) -> ClasificacionTipo: ...


class ReconocedorEntidadesPort(Protocol):
    """NER verificador: encuentra en el texto OCR los valores impresos de cada campo."""

    @property
    def version(self) -> str: ...

    def reconocer(self, texto: str) -> tuple[EntidadReconocida, ...]: ...


class FirmantePort(Protocol):
    @property
    def direccion(self) -> str: ...

    def firmar(self, resultado: ResultadoValidacion) -> ResultadoFirmado: ...
