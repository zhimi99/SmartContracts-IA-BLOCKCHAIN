"""Adaptador Tesseract 5, línea base comparativa. Requiere el extra `tesseract` y el binario con `spa`."""

from __future__ import annotations

import cv2
import numpy as np

from idp.domain.modelos import ImagenDocumento, TextoOcr


class OcrTesseract:
    nombre = "tesseract-5"

    def __init__(self, idioma: str = "spa") -> None:
        import pytesseract  # importación diferida: dependencia opcional

        self._pytesseract = pytesseract
        self._idioma = idioma

    def reconocer(self, imagen: ImagenDocumento) -> TextoOcr:
        matriz = cv2.imdecode(np.frombuffer(imagen.contenido, dtype=np.uint8), cv2.IMREAD_GRAYSCALE)
        datos = self._pytesseract.image_to_data(
            matriz, lang=self._idioma, output_type=self._pytesseract.Output.DICT
        )
        palabras = [
            (texto, float(conf))
            for texto, conf in zip(datos["text"], datos["conf"], strict=True)
            if texto.strip() and float(conf) >= 0
        ]
        confianza = sum(c for _, c in palabras) / len(palabras) / 100 if palabras else 0.0
        return TextoOcr(texto=" ".join(t for t, _ in palabras), confianza=confianza)
