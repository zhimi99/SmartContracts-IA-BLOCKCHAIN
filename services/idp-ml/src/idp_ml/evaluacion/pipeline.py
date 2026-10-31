"""Evaluación de punta a punta del caso de uso `ValidarDocumento` sobre un corpus etiquetado.

El extractor `referencia` devuelve los valores de las etiquetas: mide las reglas, la política y el
forense suponiendo una extracción perfecta (cota superior). Con `alucinacion` > 0, cambia un campo de esa
proporción de documentos por un valor plausible pero falso, o intercambia dos campos del mismo tipo, como
haría un extractor que alucina: así se mide cuánto de eso atrapan el anclaje OCR (v2) y el NER (v3). Con
`claude`, `local`, `respaldo` o `consenso` se usa el extractor real del servicio (variables `IDP_*`).
"""

from __future__ import annotations

import random
import time
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from datetime import time as hora
from pathlib import Path
from typing import Literal

from eth_account import Account
from idp.application.validar_documento import SolicitudValidacion, ValidarDocumento
from idp.domain.campos import TipoCampo, especificaciones
from idp.domain.errores import ErrorIdp
from idp.domain.modelos import CampoExtraido, DocumentoExtraido, ImagenDocumento, TipoDocumento
from idp.domain.politica import POLITICA_V2, POLITICA_V3, PoliticaValidacion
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
    """Devuelve los valores etiquetados del ejemplo en curso con una confianza fija, y alucina en una
    proporción de los documentos (`alucinacion`)."""

    version = "referencia"

    def __init__(self, confianza: float = 0.95, alucinacion: float = 0.0, semilla: int = 20261031) -> None:
        self._confianza = confianza
        self._alucinacion = alucinacion
        self._rng = random.Random(semilla)
        self.actual: Ejemplo | None = None
        self.alterado = ""
        """`campo:clase` del valor alterado en la última extracción, o vacío."""

    def extraer(
        self, tipo: TipoDocumento, paginas: Sequence[ImagenDocumento], texto_ocr: str | None
    ) -> DocumentoExtraido:
        assert self.actual is not None, "Asigna el ejemplo antes de extraer"
        valores = {
            spec.nombre: self.actual.campos.get(spec.nombre) or None for spec in especificaciones(tipo)
        }
        self.alterado = ""
        if self.actual.etiqueta != "ILEGIBLE" and self._rng.random() < self._alucinacion:
            self.alterado = alucinar(tipo, valores, self._rng)
        campos = {
            nombre: CampoExtraido(nombre, valor, self._confianza if valor else 0.0, fuente=self.version)
            for nombre, valor in valores.items()
        }
        return DocumentoExtraido(tipo, campos, self.version)


def alucinar(tipo: TipoDocumento, valores: dict[str, str | None], rng: random.Random) -> str:
    """Cambia en `valores` un campo presente y devuelve `campo:clase`, o vacío si no hay qué cambiar."""
    specs = [s for s in especificaciones(tipo) if valores.get(s.nombre)]
    pares = [
        (a.nombre, b.nombre)
        for i, a in enumerate(specs)
        for b in specs[i + 1 :]
        if a.tipo is b.tipo
        and a.tipo in (TipoCampo.CEDULA, TipoCampo.NOMBRE, TipoCampo.FECHA)
        and valores[a.nombre] != valores[b.nombre]
    ]
    if pares and rng.random() < 0.25:
        a, b = rng.choice(pares)
        valores[a], valores[b] = valores[b], valores[a]
        return f"{a}:intercambio"
    if not specs:
        return ""
    spec = rng.choice(specs)
    valor = valores[spec.nombre] or ""
    match spec.tipo:
        case TipoCampo.CEDULA | TipoCampo.RUC:
            from idp_ml.sintetico.identidades import generar_cedula, generar_ruc_sociedad

            nuevo = generar_cedula(rng) if spec.tipo is TipoCampo.CEDULA else generar_ruc_sociedad(rng)
        case TipoCampo.FECHA:
            dias = rng.choice([-1, 1]) * rng.randint(20, 800)
            nuevo = (date.fromisoformat(valor) + timedelta(days=dias)).isoformat()
        case TipoCampo.PERIODO:
            anio, mes = map(int, valor.split("-"))
            indice = anio * 12 + mes - 1 + rng.choice([-1, 1]) * rng.randint(1, 6)
            nuevo = f"{indice // 12:04d}-{indice % 12 + 1:02d}"
        case TipoCampo.MONTO:
            nuevo = f"{float(valor) * rng.uniform(1.15, 1.8):.2f}"
        case _:
            from idp_ml.sintetico.identidades import generar_inmueble, generar_persona

            nuevo = (
                generar_persona(rng, date(2026, 1, 1)).nombre_completo
                if spec.tipo is TipoCampo.NOMBRE
                else generar_inmueble(rng).direccion
            )
    valores[spec.nombre] = nuevo
    return f"{spec.nombre}:{spec.tipo.value.lower()}"


@dataclass(frozen=True)
class ConfigEvaluacion:
    extractor: Extractor = "referencia"
    forense: bool = True
    ocr: Literal["ninguno", "tesseract", "paddle"] = "ninguno"
    particion: str = "prueba"
    modelos: Path | None = None
    """Carpeta con `clasificador/` y `ner/` en ONNX: activa la política v3 (requiere forense y OCR)."""
    alucinacion: float = 0.0


def construir(
    config: ConfigEvaluacion, corpus: Corpus
) -> tuple[ValidarDocumento, ExtractorReferencia | None]:
    referencia = (
        ExtractorReferencia(alucinacion=config.alucinacion) if config.extractor == "referencia" else None
    )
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
    clasificador = reconocedor = None
    politica = POLITICA_V2 if config.forense else PoliticaValidacion()
    if config.modelos is not None:
        from idp.infrastructure.modelos_texto import ClasificadorTipoOnnx, ReconocedorEntidadesOnnx

        clasificador = ClasificadorTipoOnnx(config.modelos / "clasificador")
        reconocedor = ReconocedorEntidadesOnnx(config.modelos / "ner")
        politica = POLITICA_V3
    caso = ValidarDocumento(
        preprocesador=PreprocesadorOpenCV(),
        extractor=extractor,
        firmante=FirmanteEip712(Account.create().key.hex(), 1337),
        politica=politica,
        ocr=_ocr(config.ocr),
        reloj=lambda: ahora,
        forense=AnalizadorForense() if config.forense else None,
        clasificador=clasificador,
        reconocedor=reconocedor,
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
                referencia.alterado if referencia is not None else "",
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
        "alucinaciones": metricas.deteccion_alucinaciones(resultados),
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
