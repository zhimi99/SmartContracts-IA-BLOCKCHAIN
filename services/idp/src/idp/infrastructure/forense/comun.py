"""Utilidades compartidas por las técnicas forenses: decodificación y calibración."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import cast

import cv2
import numpy as np
from numpy.typing import NDArray

Bgr = NDArray[np.uint8]


@dataclass(frozen=True)
class Calibracion:
    """Convierte el estadístico de una técnica en una puntuación 0-1 con 0,5 en `umbral`."""

    umbral: float
    escala: float

    def puntuar(self, valor: float) -> float:
        return round(1 / (1 + math.exp(-(valor - self.umbral) / self.escala)), 4)


def decodificar(contenido: bytes) -> Bgr | None:
    imagen = cv2.imdecode(np.frombuffer(contenido, dtype=np.uint8), cv2.IMREAD_COLOR)
    return cast(Bgr, imagen) if imagen is not None and imagen.size else None
