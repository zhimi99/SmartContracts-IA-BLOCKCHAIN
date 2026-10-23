"""Adaptador PaddleOCR 3.x (PP-OCRv5). Requiere el extra `paddle`: `uv sync --extra paddle`."""

from __future__ import annotations

from typing import Any

import cv2
import numpy as np

from idp.domain.modelos import ImagenDocumento, TextoOcr


class OcrPaddle:
    nombre = "paddleocr-ppocrv5"

    def __init__(self, idioma: str = "es") -> None:
        from paddleocr import PaddleOCR  # importación diferida: dependencia opcional y pesada

        # El preprocesamiento propio ya corrige orientación y perspectiva.
        self._motor: Any = PaddleOCR(
            lang=idioma,
            use_doc_orientation_classify=False,
            use_doc_unwarping=False,
            use_textline_orientation=False,
        )

    def reconocer(self, imagen: ImagenDocumento) -> TextoOcr:
        matriz = cv2.imdecode(np.frombuffer(imagen.contenido, dtype=np.uint8), cv2.IMREAD_COLOR)
        textos: list[str] = []
        puntajes: list[float] = []
        for resultado in self._motor.predict(matriz):
            textos.extend(resultado["rec_texts"])
            puntajes.extend(float(p) for p in resultado["rec_scores"])
        confianza = sum(puntajes) / len(puntajes) if puntajes else 0.0
        return TextoOcr(texto="\n".join(textos), confianza=confianza)
