"""Entidades y objetos de valor del motor IDP. Sin dependencias de frameworks."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime
from enum import StrEnum
from typing import TYPE_CHECKING

from idp.domain.forense import AnalisisForense

if TYPE_CHECKING:  # comprension importa TipoDocumento de este módulo
    from idp.domain.comprension import ComprensionTexto


class TipoDocumento(StrEnum):
    """Tipos de documento admitidos; el código on-chain es el `uint8 tipo` del esquema EAS."""

    CEDULA = "CEDULA"
    CONTRATO_ARRIENDO = "CONTRATO_ARRIENDO"
    ROL_DE_PAGOS = "ROL_DE_PAGOS"
    CERTIFICADO_PROPIEDAD = "CERTIFICADO_PROPIEDAD"
    PLANILLA_SERVICIOS = "PLANILLA_SERVICIOS"

    @property
    def codigo(self) -> int:
        return list(TipoDocumento).index(self) + 1


class Severidad(StrEnum):
    INFO = "INFO"
    ADVERTENCIA = "ADVERTENCIA"
    ERROR = "ERROR"


class Decision(StrEnum):
    APROBADO = "APROBADO"
    REVISION_HUMANA = "REVISION_HUMANA"
    RECHAZADO = "RECHAZADO"

    @property
    def codigo(self) -> int:
        return list(Decision).index(self) + 1


@dataclass(frozen=True)
class ImagenDocumento:
    """Página normalizada lista para OCR o para el extractor (PNG)."""

    contenido: bytes
    media_type: str = "image/png"


@dataclass(frozen=True)
class TextoOcr:
    texto: str
    confianza: float


@dataclass(frozen=True)
class CampoExtraido:
    nombre: str
    valor: str | None
    confianza: float
    fuente: str = ""
    discrepancia: bool = False

    @property
    def presente(self) -> bool:
        return self.valor is not None and self.valor.strip() != ""


@dataclass(frozen=True)
class DocumentoExtraido:
    tipo: TipoDocumento
    campos: dict[str, CampoExtraido]
    extractor: str

    def valor(self, nombre: str) -> str | None:
        campo = self.campos.get(nombre)
        return campo.valor if campo is not None and campo.presente else None

    def confianza_media(self) -> float:
        presentes = [c.confianza for c in self.campos.values() if c.presente]
        return sum(presentes) / len(presentes) if presentes else 0.0


@dataclass(frozen=True)
class Hallazgo:
    campo: str
    severidad: Severidad
    mensaje: str
    confianza: float | None = None


@dataclass(frozen=True)
class DatosDeclarados:
    """Lo que la plataforma afirma de la parte; se contrasta con lo extraído del documento."""

    nombre_completo: str | None = None
    identificacion: str | None = None


@dataclass(frozen=True)
class ContextoValidacion:
    fecha_referencia: date
    declarado: DatosDeclarados = field(default_factory=DatosDeclarados)
    texto_ocr: TextoOcr | None = None
    forense: AnalisisForense | None = None
    comprension: ComprensionTexto | None = None


@dataclass(frozen=True)
class ResultadoValidacion:
    doc_hash: bytes
    tipo: TipoDocumento
    decision: Decision
    score: float
    hallazgos: tuple[Hallazgo, ...]
    campos: dict[str, str | None]
    model_version: str
    emitido_en: datetime

    def __post_init__(self) -> None:
        if len(self.doc_hash) != 32:
            raise ValueError("doc_hash debe tener 32 bytes (SHA-256)")
        if not 0.0 <= self.score <= 1.0:
            raise ValueError("score fuera de [0, 1]")

    @property
    def score_bps(self) -> int:
        """Score en puntos básicos (0-10000), formato `uint16` del esquema EAS."""
        return round(self.score * 10_000)


@dataclass(frozen=True)
class ResultadoFirmado:
    resultado: ResultadoValidacion
    firma: str
    firmante: str
