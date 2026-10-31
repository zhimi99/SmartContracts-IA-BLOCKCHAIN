"""Evaluación de punta a punta del caso de uso `ValidarDocumento` sobre un corpus etiquetado.

El extractor `referencia` devuelve los valores de las etiquetas: mide las reglas, la política y el
forense suponiendo una extracción perfecta (cota superior). Con `claude`, `local`, `respaldo` o
`consenso` se usa el extractor real del servicio, configurado con las variables `IDP_*`.
"""

from __future__ import annotations

import time
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from datetime import time as hora
from typing import Literal

from eth_account import Account
from idp.application.validar_documento import SolicitudValidacion, ValidarDocumento
from idp.domain.campos import especificaciones
from idp.domain.errores import ErrorIdp
from idp.domain.modelos import CampoExtraido, DocumentoExtraido, ImagenDocumento, TipoDocumento
from idp.domain.politica import POLITICA_V2, PoliticaValidacion
from idp.domain.puertos import ExtractorPort, OcrPort
from idp.infrastructure.firmante_eip712 import FirmanteEip712
from idp.infrastructure.forense.analizador import AnalizadorForense
from idp.infrastructure.preprocesamiento_opencv import PreprocesadorOpenCV
from pydantic import SecretStr

from idp_ml.evaluacion import metricas
from idp_ml.evaluacion.corpus import Corpus, Ejemplo
from idp_ml.evaluacion.metricas import Resultado

Extractor = Literal["referencia", "claude", "local", "respaldo", "consenso"]


class ExtractorReferencia:
    """Devuelve los valores etiquetados del ejemplo en curso con una confianza fija."""

    version = "referencia"

    def __init__(self, confianza: float = 0.95) -> None:
        self._confianza = confianza
        self.actual: Ejemplo | None = None

    def extraer(
        self, tipo: TipoDocumento, paginas: Sequence[ImagenDocumento], texto_ocr: str | None
    ) -> DocumentoExtraido:
        assert self.actual is not None, "Asigna el ejemplo antes de extraer"
        campos = {
            spec.nombre: CampoExtraido(
                spec.nombre,
                self.actual.campos.get(spec.nombre) or None,
                self._confianza if self.actual.campos.get(spec.nombre) else 0.0,
                fuente=self.version,
            )
            for spec in especificaciones(tipo)
        }
        return DocumentoExtraido(tipo, campos, self.version)


@dataclass(frozen=True)
class ConfigEvaluacion:
    extractor: Extractor = "referencia"
    forense: bool = True
    ocr: Literal["ninguno", "tesseract", "paddle"] = "ninguno"
    particion: str = "prueba"


def construir(
    config: ConfigEvaluacion, corpus: Corpus
) -> tuple[ValidarDocumento, ExtractorReferencia | None]:
    referencia = ExtractorReferencia() if config.extractor == "referencia" else None
    extractor: ExtractorPort
    if referencia is not None:
        extractor = referencia
    else:
        from idp.config import Configuracion
        from idp.contenedor import construir_extractor

        # El firmante y el token no se usan aquí; el extractor toma sus credenciales del entorno (IDP_*).
        cfg = Configuracion(
            extractor=config.extractor,  # type: ignore[arg-type]  # «referencia» ya se descartó arriba
            firmante_clave_privada=SecretStr("0x" + "11" * 32),
            token_servicio=SecretStr("-"),
        )
        extractor = construir_extractor(cfg)
    ahora = datetime.combine(corpus.referencia, hora(12), UTC)
    caso = ValidarDocumento(
        preprocesador=PreprocesadorOpenCV(),
        extractor=extractor,
        firmante=FirmanteEip712(Account.create().key.hex(), 1337),
        politica=POLITICA_V2 if config.forense else PoliticaValidacion(),
        ocr=_ocr(config.ocr),
        reloj=lambda: ahora,
        forense=AnalizadorForense() if config.forense else None,
    )
    return caso, referencia


def evaluar(config: ConfigEvaluacion, corpus: Corpus) -> list[Resultado]:
    caso, referencia = construir(config, corpus)
    resultados = []
    for ejemplo in corpus.particion(config.particion):
        if referencia is not None:
            referencia.actual = ejemplo
        inicio = time.perf_counter()
        try:
            firmado = caso.ejecutar(
                SolicitudValidacion(
                    ejemplo.tipo, ejemplo.ruta.read_bytes(), ejemplo.media_type, ejemplo.declarado
                )
            )
            decision, campos = firmado.resultado.decision.value, firmado.resultado.campos
            hallazgos = tuple(
                f"{h.severidad.value}:{h.campo}:{h.mensaje}" for h in firmado.resultado.hallazgos
            )
        except ErrorIdp as error:
            decision, campos, hallazgos = "RECHAZADO", {}, (f"ERROR:excepcion:{error}",)
        resultados.append(
            Resultado(
                ejemplo.archivo,
                ejemplo.tipo.value,
                ejemplo.etiqueta,
                ejemplo.tecnica,
                decision,
                ejemplo.campos,
                campos,
                hallazgos,
                time.perf_counter() - inicio,
            )
        )
    return resultados


def informe(resultados: Sequence[Resultado]) -> dict[str, object]:
    return {
        "n": len(resultados),
        "decision": metricas.resumen_decision(resultados),
        "matriz": metricas.matriz_decision(resultados),
        "porTecnica": metricas.deteccion_por_tecnica(resultados),
        "exactitudCampos": metricas.exactitud_campos(resultados),
        "latencia": metricas.latencias(resultados),
    }


def _ocr(nombre: str) -> OcrPort | None:
    match nombre:
        case "tesseract":
            from idp.infrastructure.ocr.tesseract import OcrTesseract

            return OcrTesseract()
        case "paddle":
            from idp.infrastructure.ocr.paddle import OcrPaddle

            return OcrPaddle()
        case _:
            return None
