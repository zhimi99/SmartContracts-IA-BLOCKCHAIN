"""Caso de uso: validar un documento y devolver el resultado firmado para el oráculo."""

from __future__ import annotations

import hashlib
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime

from idp.domain.comprension import ComprensionTexto
from idp.domain.modelos import (
    ContextoValidacion,
    DatosDeclarados,
    ImagenDocumento,
    ResultadoFirmado,
    ResultadoValidacion,
    TextoOcr,
    TipoDocumento,
)
from idp.domain.politica import PoliticaValidacion
from idp.domain.puertos import (
    AnalizadorForensePort,
    ClasificadorTipoPort,
    ExtractorPort,
    FirmantePort,
    OcrPort,
    PreprocesadorPort,
    ReconocedorEntidadesPort,
)
from idp.domain.reglas.motor import OCR_CONFIABLE, evaluar


@dataclass(frozen=True)
class SolicitudValidacion:
    tipo: TipoDocumento
    contenido: bytes
    media_type: str
    declarado: DatosDeclarados = field(default_factory=DatosDeclarados)
    sal: bytes | None = None
    """Sal de 32 bytes de la API (ADR 0018). Sin sal, la huella es el SHA-256 del archivo."""

    def __post_init__(self) -> None:
        if self.sal is not None and len(self.sal) != 32:
            raise ValueError("La sal debe tener 32 bytes")


class ValidarDocumento:
    def __init__(
        self,
        preprocesador: PreprocesadorPort,
        extractor: ExtractorPort,
        firmante: FirmantePort,
        politica: PoliticaValidacion | None = None,
        ocr: OcrPort | None = None,
        reloj: Callable[[], datetime] = lambda: datetime.now(UTC),
        forense: AnalizadorForensePort | None = None,
        clasificador: ClasificadorTipoPort | None = None,
        reconocedor: ReconocedorEntidadesPort | None = None,
    ) -> None:
        self._preprocesador = preprocesador
        self._extractor = extractor
        self._firmante = firmante
        self._politica = politica or PoliticaValidacion()
        self._ocr = ocr
        self._reloj = reloj
        self._forense = forense
        self._clasificador = clasificador
        self._reconocedor = reconocedor
        if (forense is not None) != self._politica.incluye_forense:
            raise ValueError("El análisis forense requiere la política v2, y la política v2 lo requiere")
        modelos = (clasificador, reconocedor)
        if any(m is not None for m in modelos) != self._politica.incluye_modelos_texto or (
            self._politica.incluye_modelos_texto and (None in modelos or ocr is None)
        ):
            raise ValueError("La política v3 requiere el OCR, el clasificador y el NER, y ellos la requieren")

    @property
    def model_version(self) -> str:
        """Identificador que viaja on-chain como `bytes32 modelVersion`."""
        return f"{self._extractor.version}/p{self._politica.version}"

    @property
    def firmante(self) -> str:
        return self._firmante.direccion

    def ejecutar(self, solicitud: SolicitudValidacion) -> ResultadoFirmado:
        ahora = self._reloj()
        paginas = self._preprocesador.preparar(solicitud.contenido, solicitud.media_type)
        texto_ocr = _leer(self._ocr, paginas) if self._ocr else None
        forense = self._forense.analizar(solicitud.contenido, solicitud.media_type) if self._forense else None
        comprension = self._comprender(texto_ocr)

        documento = self._extractor.extraer(solicitud.tipo, paginas, texto_ocr.texto if texto_ocr else None)
        contexto = ContextoValidacion(
            fecha_referencia=ahora.date(),
            declarado=solicitud.declarado,
            texto_ocr=texto_ocr,
            forense=forense,
            comprension=comprension,
        )
        hallazgos = evaluar(documento, contexto, self._politica)
        decision, score = self._politica.decidir(documento, hallazgos)

        resultado = ResultadoValidacion(
            doc_hash=huella(solicitud.contenido, solicitud.sal),
            tipo=solicitud.tipo,
            decision=decision,
            score=score,
            hallazgos=tuple(hallazgos),
            campos={nombre: campo.valor for nombre, campo in documento.campos.items()},
            model_version=self.model_version,
            emitido_en=ahora,
        )
        return self._firmante.firmar(resultado)

    def _comprender(self, texto_ocr: TextoOcr | None) -> ComprensionTexto | None:
        """Clasificador y NER sobre el texto OCR; sin texto confiable no hay nada que contrastar."""
        if self._clasificador is None or self._reconocedor is None or texto_ocr is None:
            return None
        if not texto_ocr.texto.strip() or texto_ocr.confianza < OCR_CONFIABLE:
            return None
        return ComprensionTexto(
            self._clasificador.clasificar(texto_ocr.texto), self._reconocedor.reconocer(texto_ocr.texto)
        )


def huella(contenido: bytes, sal: bytes | None) -> bytes:
    """`SHA-256(sal ‖ SHA-256(archivo))`: la huella que se atesta on-chain (ADR 0018)."""
    digest = hashlib.sha256(contenido).digest()
    return hashlib.sha256(sal + digest).digest() if sal is not None else digest


def _leer(ocr: OcrPort, paginas: list[ImagenDocumento]) -> TextoOcr:
    lecturas = [ocr.reconocer(p) for p in paginas]
    if not lecturas:
        return TextoOcr("", 0.0)
    return TextoOcr(
        texto="\n".join(lectura.texto for lectura in lecturas),
        confianza=sum(lectura.confianza for lectura in lecturas) / len(lecturas),
    )
