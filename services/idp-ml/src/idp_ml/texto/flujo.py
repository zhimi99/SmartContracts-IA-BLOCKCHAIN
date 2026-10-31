"""Flujo completo de `idp-ml entrenar-texto`: datos, entrenamiento, exportación ONNX, evaluación y registro.

Entrena con la partición de entrenamiento (más copias con ruido de OCR), elige nada con validación (no hay
búsqueda de hiperparámetros) y evalúa en prueba con los modelos ya exportados, cargados con los mismos
adaptadores ONNX que usa el servicio.
"""

from __future__ import annotations

import hashlib
import json
import random
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from idp.infrastructure.modelos_texto import ClasificadorTipoOnnx, ReconocedorEntidadesOnnx

from idp_ml.evaluacion import ocr
from idp_ml.evaluacion.corpus import Corpus
from idp_ml.evaluacion.seguimiento import Corrida
from idp_ml.texto import evaluacion
from idp_ml.texto.datos import aumentar, con_ruido, desde_corpus
from idp_ml.texto.entrenamiento import DESDE_CERO, ConfigEntrenamiento, Tarea, entrenar, exportar

CARPETAS: dict[Tarea, str] = {"clasificacion": "clasificador", "ner": "ner"}


@dataclass(frozen=True)
class ConfigFlujo:
    salida: Path
    base: str = DESDE_CERO
    epocas: int | None = None
    copias: int = 3
    hilos: int | None = None
    con_ocr: bool = True
    semilla: int = 20261031

    @property
    def epocas_efectivas(self) -> int:
        return self.epocas if self.epocas is not None else (12 if self.base == DESDE_CERO else 4)

    @property
    def nombre_base(self) -> str:
        return re.sub(r"[^a-z0-9]+", "-", self.base.split("/")[-1].lower()).strip("-")

    def parametros(self) -> dict[str, Any]:
        return {
            "base": self.base,
            "epocas": self.epocas_efectivas,
            "copias_ruido": self.copias,
            "semilla": self.semilla,
            "evaluacion_ocr": self.con_ocr,
        }


def ejecutar(config: ConfigFlujo, corpus: Corpus, corrida: Corrida) -> dict[str, Any]:
    entrenamiento = aumentar(desde_corpus(corpus, "entrenamiento"), config.copias, config.semilla)
    informe: dict[str, Any] = {"ejemplosEntrenamiento": len(entrenamiento)}
    for tarea, carpeta in CARPETAS.items():
        entrenada = entrenar(
            ConfigEntrenamiento(tarea, config.base, config.epocas_efectivas, semilla=config.semilla),
            entrenamiento,
            config.hilos,
        )
        destino = exportar(entrenada, config.salida / carpeta, version="pendiente")
        version = _fijar_version(destino, f"{CARPETAS[tarea]}-{config.nombre_base}")
        informe[tarea] = {"version": version, "perdidas": entrenada.perdidas, "segundos": entrenada.segundos}
        corrida.metricas(
            {f"{tarea}.perdida_final": entrenada.perdidas[-1], f"{tarea}.segundos": entrenada.segundos}
        )

    clasificador = ClasificadorTipoOnnx(config.salida / CARPETAS["clasificacion"])
    reconocedor = ReconocedorEntidadesOnnx(config.salida / CARPETAS["ner"])
    prueba = desde_corpus(corpus, "prueba")
    rng = random.Random(config.semilla + 1)
    ruidosa = [con_ruido(e, rng, 0.05) for e in prueba]
    tipos = {e.archivo: e.tipo for e in prueba}
    informe["impreso"] = {
        "clasificacion": evaluacion.clasificacion(clasificador, {e.archivo: e.texto for e in prueba}, tipos),
        "ner": evaluacion.ner_por_tramo(reconocedor, prueba),
    }
    informe["impresoConRuido"] = {
        "clasificacion": evaluacion.clasificacion(clasificador, {e.archivo: e.texto for e in ruidosa}, tipos),
        "ner": evaluacion.ner_por_tramo(reconocedor, ruidosa),
    }
    if config.con_ocr:
        legibles = [e for e in corpus.particion("prueba") if e.etiqueta != "ILEGIBLE"]
        leidos = ocr.textos(legibles, cache=config.salida / "ocr-prueba.json")
        textos = {archivo: texto for archivo, (texto, _) in leidos.items()}
        informe["ocr"] = {
            "clasificacion": evaluacion.clasificacion(
                clasificador, textos, {e.archivo: e.tipo.value for e in legibles}
            ),
            "verificacion": evaluacion.verificacion(reconocedor, legibles, textos),
        }
    corrida.metricas(_metricas(informe))
    corrida.json(informe, "informe.json")
    for carpeta in CARPETAS.values():
        corrida.json(
            json.loads((config.salida / carpeta / "modelo.json").read_text("utf-8")), f"{carpeta}.json"
        )
    return informe


def _fijar_version(carpeta: Path, prefijo: str) -> str:
    """La versión del modelo lleva la huella de sus pesos: dos entrenamientos distintos no se confunden."""
    huella = hashlib.sha256((carpeta / "modelo.onnx").read_bytes()).hexdigest()[:10]
    version = f"{prefijo}-{huella}"
    meta = json.loads((carpeta / "modelo.json").read_text("utf-8"))
    meta["version"] = version
    (carpeta / "modelo.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), "utf-8")
    return version


def _metricas(informe: dict[str, Any]) -> dict[str, float]:
    metricas: dict[str, float] = {}
    for conjunto in ("impreso", "impresoConRuido", "ocr"):
        datos = informe.get(conjunto)
        if not datos:
            continue
        metricas[f"{conjunto}.clasificacion.exactitud"] = datos["clasificacion"]["exactitud"]
        if "ner" in datos:
            for k in ("precision", "exhaustividad", "f1"):
                metricas[f"{conjunto}.ner.{k}"] = datos["ner"]["global"][k]
        if "verificacion" in datos:
            for k in ("encontrado", "coincide", "falsa_alarma"):
                metricas[f"{conjunto}.verificacion.{k}"] = datos["verificacion"]["global"][k]
    return metricas
