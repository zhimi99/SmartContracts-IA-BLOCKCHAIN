"""Adaptador `AnalizadorForensePort`: combina las técnicas sobre el archivo original.

Un PDF escaneado guarda cada página como un JPEG embebido; se extrae ese JPEG sin decodificarlo para
que ELA vea su historial de compresión real, cosa que rasterizar la página destruiría.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field

import pypdfium2 as pdfium
import pypdfium2.raw as pdfium_c

from idp.domain.forense import AnalisisForense, IndicioForense
from idp.infrastructure.forense import metadatos
from idp.infrastructure.forense.comun import Bgr, Calibracion, decodificar
from idp.infrastructure.forense.ela import estadistico_ela

log = logging.getLogger(__name__)

VERSION = "f1"

TECNICAS: dict[str, tuple[Callable[[Bgr], float], str]] = {
    "ela": (
        estadistico_ela,
        "La zona con más error de compresión llega a {:.2f} veces el error típico del texto",
    ),
}
"""Técnicas de imagen. Ruido y copia-movimiento se evaluaron y se descartaron (ADR 0022)."""


@dataclass(frozen=True)
class CalibracionForense:
    """Umbrales por técnica, calibrados con `idp-ml calibrar-forense` (ver ADR 0022)."""

    tecnicas: dict[str, Calibracion] = field(
        default_factory=lambda: {"ela": Calibracion(umbral=2.41, escala=0.6)}
    )


class AnalizadorForense:
    def __init__(self, calibracion: CalibracionForense | None = None, max_paginas: int = 5) -> None:
        self._cal = calibracion or CalibracionForense()
        self._max_paginas = max_paginas

    @property
    def version(self) -> str:
        return VERSION

    def analizar(self, contenido: bytes, media_type: str) -> AnalisisForense:
        indicios = self.metadatos(contenido, media_type)
        for tecnica, valor in self.estadisticos(contenido, media_type).items():
            calibracion = self._cal.tecnicas[tecnica]
            plantilla = TECNICAS[tecnica][1]
            indicios.append(IndicioForense(tecnica, calibracion.puntuar(valor), plantilla.format(valor)))
        return AnalisisForense(tuple(indicios))

    def estadisticos(self, contenido: bytes, media_type: str) -> dict[str, float]:
        """Valor crudo de cada técnica de imagen (el máximo entre páginas), antes de calibrar."""
        imagenes = self._jpegs_de_pdf(contenido) if media_type == "application/pdf" else iter([contenido])
        valores: dict[str, float] = {}
        for crudo in imagenes:
            imagen = decodificar(crudo)
            if imagen is None:
                continue
            for tecnica, (estadistico, _) in TECNICAS.items():
                valores[tecnica] = max(valores.get(tecnica, 0.0), estadistico(imagen))
        return valores

    def metadatos(self, contenido: bytes, media_type: str) -> list[IndicioForense]:
        if media_type != "application/pdf":
            return metadatos.analizar_imagen(contenido)
        try:
            pdf = pdfium.PdfDocument(contenido)
        except pdfium.PdfiumError:
            return []
        try:
            info = pdf.get_metadata_dict()
        finally:
            pdf.close()
        return metadatos.analizar_pdf(contenido, info.get("Producer", ""), info.get("Creator", ""))

    def _jpegs_de_pdf(self, contenido: bytes) -> Iterator[bytes]:
        try:
            pdf = pdfium.PdfDocument(contenido)
        except pdfium.PdfiumError:
            return
        try:
            for indice in range(min(len(pdf), self._max_paginas)):
                for objeto in pdf[indice].get_objects(filter=[pdfium_c.FPDF_PAGEOBJ_IMAGE], max_depth=2):
                    if isinstance(objeto, pdfium.PdfImage) and objeto.get_filters() == ["DCTDecode"]:
                        yield bytes(objeto.get_data(decode_simple=False))
        except pdfium.PdfiumError as error:
            log.warning("No se pudieron extraer las imágenes del PDF: %s", error)
        finally:
            pdf.close()
