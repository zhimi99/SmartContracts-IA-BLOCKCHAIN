"""Dobles de prueba y datos sintéticos. Ninguna persona real: nombres y cédulas son ficticios."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import UTC, date, datetime

from idp.domain.campos import especificaciones
from idp.domain.comprension import ClasificacionTipo, EntidadReconocida
from idp.domain.forense import AnalisisForense, IndicioForense
from idp.domain.modelos import (
    CampoExtraido,
    DocumentoExtraido,
    ImagenDocumento,
    TextoOcr,
    TipoDocumento,
)

HOY = date(2027, 1, 15)
AHORA = datetime(2027, 1, 15, 12, 0, tzinfo=UTC)

CEDULA_VALIDA = "1710034065"
CEDULA_VALIDA_2 = "0923456784"

CAMPOS_VALIDOS: dict[TipoDocumento, dict[str, str]] = {
    TipoDocumento.CEDULA: {
        "cedula": CEDULA_VALIDA,
        "nombreCompleto": "PÉREZ LÓPEZ MARÍA JOSÉ",
        "fechaNacimiento": "1990-05-20",
        "fechaExpiracion": "2031-05-20",
    },
    TipoDocumento.CONTRATO_ARRIENDO: {
        "nombreArrendador": "ANDRADE VERA LUIS ALBERTO",
        "cedulaArrendador": CEDULA_VALIDA_2,
        "nombreArrendatario": "PÉREZ LÓPEZ MARÍA JOSÉ",
        "cedulaArrendatario": CEDULA_VALIDA,
        "canonMensual": "450.00",
        "fechaInicio": "2027-02-01",
        "fechaFin": "2028-01-31",
        "direccionInmueble": "BEMANI MANZANA 12 VILLA 4",
    },
    TipoDocumento.ROL_DE_PAGOS: {
        "nombreCompleto": "PÉREZ LÓPEZ MARÍA JOSÉ",
        "cedula": CEDULA_VALIDA,
        "empleador": "COMERCIAL ANDINA S.A.",
        "rucEmpleador": "1790011674001",
        "periodo": "2026-12",
        "ingresoNeto": "1250.40",
    },
    TipoDocumento.CERTIFICADO_PROPIEDAD: {
        "nombrePropietario": "ANDRADE VERA LUIS ALBERTO",
        "cedulaPropietario": CEDULA_VALIDA_2,
        "claveCatastral": "09-01-12-004",
        "direccionInmueble": "BEMANI MANZANA 12 VILLA 4",
        "fechaEmision": "2026-12-20",
    },
    TipoDocumento.PLANILLA_SERVICIOS: {
        "nombreTitular": "ANDRADE VERA LUIS ALBERTO",
        "direccionInmueble": "BEMANI MANZANA 12 VILLA 4",
        "fechaEmision": "2027-01-05",
        "totalPagar": "38.75",
    },
}


def documento(
    tipo: TipoDocumento,
    confianza: float = 0.97,
    fuente: str = "fake",
    **cambios: str | None,
) -> DocumentoExtraido:
    valores: dict[str, str | None] = {**CAMPOS_VALIDOS[tipo], **cambios}
    campos = {
        spec.nombre: CampoExtraido(
            spec.nombre,
            valores.get(spec.nombre),
            confianza if valores.get(spec.nombre) is not None else 0.0,
            fuente=fuente,
        )
        for spec in especificaciones(tipo)
    }
    return DocumentoExtraido(tipo=tipo, campos=campos, extractor=fuente)


class ExtractorFake:
    def __init__(self, resultado: DocumentoExtraido | Exception, version: str = "fake-v1") -> None:
        self._resultado = resultado
        self._version = version
        self.llamadas: list[tuple[TipoDocumento, int, str | None]] = []

    @property
    def version(self) -> str:
        return self._version

    def extraer(
        self, tipo: TipoDocumento, paginas: Sequence[ImagenDocumento], texto_ocr: str | None
    ) -> DocumentoExtraido:
        self.llamadas.append((tipo, len(paginas), texto_ocr))
        if isinstance(self._resultado, Exception):
            raise self._resultado
        return self._resultado


class PreprocesadorFake:
    def preparar(self, contenido: bytes, media_type: str) -> list[ImagenDocumento]:
        return [ImagenDocumento(contenido)]


class OcrFake:
    nombre = "ocr-fake"

    def __init__(self, texto: str, confianza: float = 0.95) -> None:
        self._lectura = TextoOcr(texto, confianza)

    def reconocer(self, imagen: ImagenDocumento) -> TextoOcr:
        return self._lectura


class ForenseFake:
    def __init__(self, *indicios: IndicioForense) -> None:
        self._analisis = AnalisisForense(indicios)
        self.llamadas: list[tuple[int, str]] = []

    @property
    def version(self) -> str:
        return "forense-fake"

    def analizar(self, contenido: bytes, media_type: str) -> AnalisisForense:
        self.llamadas.append((len(contenido), media_type))
        return self._analisis


class ClasificadorFake:
    def __init__(self, tipo: TipoDocumento, confianza: float = 0.99) -> None:
        self._clasificacion = ClasificacionTipo(tipo, confianza)
        self.textos: list[str] = []

    @property
    def version(self) -> str:
        return "clasificador-fake"

    def clasificar(self, texto: str) -> ClasificacionTipo:
        self.textos.append(texto)
        return self._clasificacion


class ReconocedorFake:
    def __init__(self, *entidades: EntidadReconocida) -> None:
        self._entidades = entidades
        self.textos: list[str] = []

    @property
    def version(self) -> str:
        return "ner-fake"

    def reconocer(self, texto: str) -> tuple[EntidadReconocida, ...]:
        self.textos.append(texto)
        return self._entidades
