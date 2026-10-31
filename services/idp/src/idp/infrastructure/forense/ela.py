"""Análisis del nivel de error (ELA).

Al volver a comprimir una imagen JPEG, las zonas que ya pasaron por una compresión parecida cambian poco;
un texto pegado después, con bordes nítidos y comprimido una vez menos, cambia más. Se compara el error
de la zona más alterada contra el error típico de las zonas con tinta del mismo documento, para no
depender de la calidad con que se guardó el archivo.
"""

from __future__ import annotations

import cv2
import numpy as np

from idp.infrastructure.forense.comun import Bgr

_CALIDAD = 85
_PISO = 0.3
"""Piso del error típico: evita dividir por casi cero en imágenes guardadas justo a la calidad de prueba."""


def estadistico_ela(imagen: Bgr) -> float:
    ok, buffer = cv2.imencode(".jpg", imagen, [cv2.IMWRITE_JPEG_QUALITY, _CALIDAD])
    if not ok:
        return 0.0
    recomprimida = cv2.imdecode(buffer, cv2.IMREAD_COLOR)
    if recomprimida is None:
        return 0.0
    error = np.abs(imagen.astype(np.float32) - recomprimida.astype(np.float32)).mean(axis=2)
    gris = cv2.cvtColor(imagen, cv2.COLOR_BGR2GRAY)
    tinta = cv2.dilate(cv2.Canny(gris, 40, 120), np.ones((7, 7), np.uint8)) > 0
    if tinta.sum() < 500:
        return 0.0
    # El suavizado convierte píxeles sueltos en zonas: una edición ocupa una palabra, no un punto.
    valores = cv2.GaussianBlur(error, (0, 0), 5)[tinta]
    return float(np.percentile(valores, 99.9) / max(float(np.percentile(valores, 90)), _PISO))
