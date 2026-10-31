"""CER y WER del OCR contra el texto que imprimió el generador, con y sin preprocesamiento."""

from __future__ import annotations

import json
import os
from collections import defaultdict
from collections.abc import Sequence
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
import pypdfium2 as pdfium
from idp.domain.modelos import ImagenDocumento
from idp.infrastructure.preprocesamiento_opencv import PreprocesadorOpenCV

from idp_ml.evaluacion.corpus import Ejemplo
from idp_ml.evaluacion.metricas import cer, wer


@dataclass(frozen=True)
class LecturaOcr:
    archivo: str
    tipo: str
    captura: str
    etiqueta: str
    variante: str
    cer: float
    wer: float
    confianza: float


def _paginas_sin_preprocesar(ejemplo: Ejemplo) -> list[ImagenDocumento]:
    """Solo rasteriza (PDF) o recodifica: la línea base del anteproyecto sin OpenCV."""
    if ejemplo.media_type == "application/pdf":
        pdf = pdfium.PdfDocument(ejemplo.ruta.read_bytes())
        try:
            imagenes = [
                np.ascontiguousarray(pagina.render(scale=200 / 72).to_numpy()[..., :3]) for pagina in pdf
            ]
        finally:
            pdf.close()
    else:
        decodificada = cv2.imdecode(np.frombuffer(ejemplo.ruta.read_bytes(), np.uint8), cv2.IMREAD_COLOR)
        imagenes = [decodificada] if decodificada is not None else []
    paginas = []
    for imagen in imagenes:
        ok, png = cv2.imencode(".png", imagen)
        if ok:
            paginas.append(ImagenDocumento(png.tobytes()))
    return paginas


def _texto(ejemplo: Ejemplo, variante: str) -> tuple[str, float]:
    from idp.infrastructure.ocr.tesseract import OcrTesseract

    # Un hilo por proceso de Tesseract: con varios procesos en paralelo, OpenMP los ahoga entre sí.
    os.environ.setdefault("OMP_THREAD_LIMIT", "1")
    ocr = OcrTesseract()
    if variante == "sin-preprocesar":
        paginas = _paginas_sin_preprocesar(ejemplo)
    else:
        preprocesador = PreprocesadorOpenCV(binarizar=variante == "opencv-binarizado")
        paginas = preprocesador.preparar(ejemplo.ruta.read_bytes(), ejemplo.media_type)
    lecturas = [ocr.reconocer(p) for p in paginas]
    texto = "\n".join(lectura.texto for lectura in lecturas)
    confianza = float(np.mean([lectura.confianza for lectura in lecturas])) if lecturas else 0.0
    return texto, confianza


def _texto_de(argumentos: tuple[Ejemplo, str]) -> tuple[str, str, float]:
    ejemplo, variante = argumentos
    return (ejemplo.archivo, *_texto(ejemplo, variante))


def textos(
    ejemplos: Sequence[Ejemplo], variante: str = "opencv", cache: Path | None = None, procesos: int = 4
) -> dict[str, tuple[str, float]]:
    """Texto y confianza de Tesseract por archivo, como los lee el servicio; con `cache`, en JSON."""
    guardados: dict[str, tuple[str, float]] = {}
    if cache is not None and cache.is_file():
        guardados = {k: (v[0], v[1]) for k, v in json.loads(cache.read_text("utf-8")).items()}
    pendientes = [(e, variante) for e in ejemplos if e.archivo not in guardados]
    if pendientes:
        with ProcessPoolExecutor(procesos) as ejecutor:
            for archivo, texto, confianza in ejecutor.map(_texto_de, pendientes, chunksize=2):
                guardados[archivo] = (texto, confianza)
        if cache is not None:
            cache.write_text(json.dumps(guardados, ensure_ascii=False), "utf-8")
    return {e.archivo: guardados[e.archivo] for e in ejemplos}


def _leer(argumentos: tuple[Ejemplo, str]) -> LecturaOcr:
    ejemplo, variante = argumentos
    texto, confianza = _texto(ejemplo, variante)
    referencia = ejemplo.anotacion.get("texto", "")
    return LecturaOcr(
        ejemplo.archivo,
        ejemplo.tipo.value,
        ejemplo.anotacion.get("captura", ""),
        ejemplo.etiqueta,
        variante,
        cer(referencia, texto),
        wer(referencia, texto),
        confianza,
    )


VARIANTES = ("sin-preprocesar", "opencv", "opencv-binarizado")


def medir(
    ejemplos: Sequence[Ejemplo], variantes: Sequence[str] = VARIANTES, procesos: int = 4
) -> list[LecturaOcr]:
    trabajos = [(e, v) for e in ejemplos if e.anotacion.get("texto") for v in variantes]
    with ProcessPoolExecutor(procesos) as ejecutor:
        return list(ejecutor.map(_leer, trabajos, chunksize=2))


def resumen(lecturas: Sequence[LecturaOcr]) -> dict[str, dict[str, float]]:
    """CER y WER medios por variante, y por variante con tipo de documento y tipo de captura."""
    grupos: dict[str, list[LecturaOcr]] = defaultdict(list)
    for lectura in lecturas:
        legible = lectura.etiqueta != "ILEGIBLE"
        for clave in (
            lectura.variante,
            f"{lectura.variante}/{lectura.tipo}",
            f"{lectura.variante}/{lectura.captura}",
            f"{lectura.variante}/{'legibles' if legible else 'ilegibles'}",
        ):
            grupos[clave].append(lectura)
    return {
        clave: {
            "n": len(g),
            "cer": float(np.mean([x.cer for x in g])),
            "wer": float(np.mean([x.wer for x in g])),
            "confianza": float(np.mean([x.confianza for x in g])),
        }
        for clave, g in sorted(grupos.items())
    }
