from __future__ import annotations

import sys
from types import SimpleNamespace
from typing import Any

import cv2
import numpy as np
import pytest

from idp.domain.modelos import ImagenDocumento
from idp.infrastructure.ocr.tesseract import OcrTesseract


def _png() -> ImagenDocumento:
    ok, png = cv2.imencode(".png", np.full((20, 20), 255, np.uint8))
    assert ok
    return ImagenDocumento(png.tobytes())


def _falso(monkeypatch: pytest.MonkeyPatch, image_to_data: Any) -> None:
    modulo = SimpleNamespace(Output=SimpleNamespace(DICT="dict"), image_to_data=image_to_data)
    monkeypatch.setitem(sys.modules, "pytesseract", modulo)


def test_lee_palabras_y_confianza(monkeypatch: pytest.MonkeyPatch) -> None:
    llamadas: list[dict[str, Any]] = []

    def image_to_data(matriz: Any, **kwargs: Any) -> dict[str, list[Any]]:
        llamadas.append(kwargs)
        return {"text": ["HOLA", " ", "MUNDO"], "conf": [90, -1, 70]}

    _falso(monkeypatch, image_to_data)
    lectura = OcrTesseract(limite_s=5).reconocer(_png())
    assert lectura.texto == "HOLA MUNDO"
    assert lectura.confianza == pytest.approx(0.8)
    assert llamadas[0]["timeout"] == 5 and llamadas[0]["lang"] == "spa"


def test_tiempo_agotado_es_pagina_sin_texto(monkeypatch: pytest.MonkeyPatch) -> None:
    def image_to_data(matriz: Any, **kwargs: Any) -> dict[str, list[Any]]:
        raise RuntimeError("Tesseract process timeout")

    _falso(monkeypatch, image_to_data)
    lectura = OcrTesseract().reconocer(_png())
    assert lectura.texto == "" and lectura.confianza == 0.0


def test_otros_errores_se_propagan(monkeypatch: pytest.MonkeyPatch) -> None:
    def image_to_data(matriz: Any, **kwargs: Any) -> dict[str, list[Any]]:
        raise RuntimeError("Failed loading language 'spa'")

    _falso(monkeypatch, image_to_data)
    with pytest.raises(RuntimeError, match="language"):
        OcrTesseract().reconocer(_png())
