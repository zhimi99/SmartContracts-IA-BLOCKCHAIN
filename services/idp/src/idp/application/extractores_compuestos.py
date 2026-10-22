"""Estrategias que combinan el extractor por API de LLM y el modelo local (ADR 0012)."""

from __future__ import annotations

import logging
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor

from idp.domain.errores import ExtraccionFallida
from idp.domain.modelos import CampoExtraido, DocumentoExtraido, ImagenDocumento, TipoDocumento
from idp.domain.puertos import ExtractorPort
from idp.domain.reglas.texto import normalizar

log = logging.getLogger(__name__)


class ExtractorConRespaldo:
    """Usa el primario (normalmente el modelo local, sin salida de datos) y recurre al respaldo si falla
    o si su confianza media queda bajo el umbral."""

    def __init__(
        self, primario: ExtractorPort, respaldo: ExtractorPort, umbral_confianza: float = 0.70
    ) -> None:
        self._primario = primario
        self._respaldo = respaldo
        self._umbral = umbral_confianza

    @property
    def version(self) -> str:
        return f"{self._primario.version}>{self._respaldo.version}"

    def extraer(
        self, tipo: TipoDocumento, paginas: Sequence[ImagenDocumento], texto_ocr: str | None
    ) -> DocumentoExtraido:
        try:
            documento = self._primario.extraer(tipo, paginas, texto_ocr)
        except ExtraccionFallida as error:
            log.warning("Extractor primario falló, se usa el respaldo: %s", error)
            return self._respaldo.extraer(tipo, paginas, texto_ocr)
        if documento.confianza_media() >= self._umbral:
            return documento
        log.info("Confianza %.2f bajo el umbral, se usa el respaldo", documento.confianza_media())
        return self._respaldo.extraer(tipo, paginas, texto_ocr)


class ExtractorConsenso:
    """Ejecuta ambos extractores en paralelo y compara campo a campo.

    Si coinciden, la confianza combinada es 1 - (1 - a)(1 - b). Si difieren, se conserva el valor más
    confiable con la menor confianza reducida a la mitad y se marca la discrepancia para revisión humana.
    """

    def __init__(self, a: ExtractorPort, b: ExtractorPort) -> None:
        self._a = a
        self._b = b

    @property
    def version(self) -> str:
        return f"{self._a.version}+{self._b.version}"

    def extraer(
        self, tipo: TipoDocumento, paginas: Sequence[ImagenDocumento], texto_ocr: str | None
    ) -> DocumentoExtraido:
        with ThreadPoolExecutor(max_workers=2) as pool:
            futuros = [pool.submit(e.extraer, tipo, paginas, texto_ocr) for e in (self._a, self._b)]
            resultados: list[DocumentoExtraido] = []
            for futuro in futuros:
                try:
                    resultados.append(futuro.result())
                except ExtraccionFallida as error:
                    log.warning("Un extractor del consenso falló: %s", error)
        if not resultados:
            raise ExtraccionFallida("Ningún extractor del consenso devolvió resultado")
        if len(resultados) == 1:
            return resultados[0]
        return _combinar(tipo, resultados[0], resultados[1], self.version)


def _combinar(
    tipo: TipoDocumento, a: DocumentoExtraido, b: DocumentoExtraido, version: str
) -> DocumentoExtraido:
    campos: dict[str, CampoExtraido] = {}
    for nombre in a.campos.keys() | b.campos.keys():
        ca, cb = a.campos.get(nombre), b.campos.get(nombre)
        presentes = [c for c in (ca, cb) if c is not None and c.presente]
        if not presentes:
            campos[nombre] = CampoExtraido(nombre, None, 0.0, fuente=version)
        elif len(presentes) == 2 and _iguales(presentes[0], presentes[1]):
            confianza = 1 - (1 - presentes[0].confianza) * (1 - presentes[1].confianza)
            campos[nombre] = CampoExtraido(nombre, presentes[0].valor, round(confianza, 4), fuente=version)
        else:
            # Valores distintos, o solo un extractor encontró el campo.
            mejor = max(presentes, key=lambda c: c.confianza)
            confianza = min(c.confianza for c in presentes) / 2
            campos[nombre] = CampoExtraido(
                nombre, mejor.valor, confianza, fuente=mejor.fuente, discrepancia=True
            )
    return DocumentoExtraido(tipo=tipo, campos=campos, extractor=version)


def _iguales(a: CampoExtraido, b: CampoExtraido) -> bool:
    return a.presente and b.presente and normalizar(a.valor or "") == normalizar(b.valor or "")
