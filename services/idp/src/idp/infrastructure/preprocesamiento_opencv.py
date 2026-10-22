"""Preprocesamiento de imágenes con OpenCV: perspectiva, inclinación, ruido y contraste.

La salida conserva escala de grises en lugar de binarizar: los VLM y PaddleOCR rinden mejor con la
imagen natural. La binarización adaptativa queda disponible para la línea base con Tesseract.
"""

from __future__ import annotations

import cv2
import numpy as np
import pypdfium2 as pdfium
from cv2.typing import MatLike
from numpy.typing import NDArray

from idp.domain.errores import DocumentoNoSoportado
from idp.domain.modelos import ImagenDocumento

Imagen = MatLike

MEDIA_TYPES_IMAGEN = {"image/png", "image/jpeg", "image/webp"}
MEDIA_TYPE_PDF = "application/pdf"


class PreprocesadorOpenCV:
    def __init__(
        self,
        dpi: int = 200,
        max_paginas: int = 5,
        lado_maximo: int = 1568,
        binarizar: bool = False,
    ) -> None:
        self._escala = dpi / 72
        self._max_paginas = max_paginas
        self._lado_maximo = lado_maximo
        self._binarizar = binarizar

    def preparar(self, contenido: bytes, media_type: str) -> list[ImagenDocumento]:
        if media_type == MEDIA_TYPE_PDF:
            imagenes = self._rasterizar_pdf(contenido)
        elif media_type in MEDIA_TYPES_IMAGEN:
            imagenes = [self._decodificar(contenido)]
        else:
            raise DocumentoNoSoportado(f"Tipo de archivo no admitido: {media_type}")
        return [self._codificar(self.procesar(img)) for img in imagenes]

    def procesar(self, imagen: Imagen) -> Imagen:
        gris = cv2.cvtColor(imagen, cv2.COLOR_BGR2GRAY) if imagen.ndim == 3 else imagen
        gris = corregir_perspectiva(gris)
        gris = corregir_inclinacion(gris)
        gris = cv2.fastNlMeansDenoising(gris, h=7)
        gris = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(gris)
        if self._binarizar:
            gris = cv2.adaptiveThreshold(
                gris, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, blockSize=31, C=15
            )
        return self._redimensionar(gris)

    def _rasterizar_pdf(self, contenido: bytes) -> list[Imagen]:
        try:
            pdf = pdfium.PdfDocument(contenido)
        except pdfium.PdfiumError as error:
            raise DocumentoNoSoportado("PDF ilegible o protegido") from error
        try:
            paginas = []
            for indice in range(min(len(pdf), self._max_paginas)):
                bitmap = pdf[indice].render(scale=self._escala)
                paginas.append(np.ascontiguousarray(bitmap.to_numpy()[..., :3]))
            return paginas
        finally:
            pdf.close()

    @staticmethod
    def _decodificar(contenido: bytes) -> Imagen:
        imagen = cv2.imdecode(np.frombuffer(contenido, dtype=np.uint8), cv2.IMREAD_COLOR)
        if imagen is None:
            raise DocumentoNoSoportado("Imagen ilegible")
        return imagen

    def _redimensionar(self, imagen: Imagen) -> Imagen:
        alto, ancho = imagen.shape[:2]
        factor = self._lado_maximo / max(alto, ancho)
        if factor >= 1:
            return imagen
        return cv2.resize(imagen, (round(ancho * factor), round(alto * factor)), interpolation=cv2.INTER_AREA)

    @staticmethod
    def _codificar(imagen: Imagen) -> ImagenDocumento:
        ok, buffer = cv2.imencode(".png", imagen)
        if not ok:
            raise DocumentoNoSoportado("No se pudo codificar la página")
        return ImagenDocumento(contenido=buffer.tobytes(), media_type="image/png")


def estimar_inclinacion(gris: Imagen) -> float:
    """Ángulo en grados (positivo = antihorario) de las líneas de texto, en [-45, 45)."""
    binaria = cv2.threshold(gris, 0, 255, cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU)[1]
    # Une los caracteres de cada línea para que el rectángulo mínimo siga la línea y no la letra.
    lineas = cv2.morphologyEx(binaria, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (25, 3)))
    puntos = cv2.findNonZero(lineas)
    if puntos is None or len(puntos) < 50:
        return 0.0
    (_, _), (ancho, alto), angulo = cv2.minAreaRect(puntos)
    if ancho < alto:
        angulo -= 90
    angulo = (angulo + 45) % 90 - 45
    return -float(angulo)


def corregir_inclinacion(gris: Imagen, minimo: float = 0.5) -> Imagen:
    angulo = estimar_inclinacion(gris)
    if abs(angulo) < minimo:
        return gris
    alto, ancho = gris.shape[:2]
    matriz = cv2.getRotationMatrix2D((ancho / 2, alto / 2), -angulo, 1.0)
    return cv2.warpAffine(gris, matriz, (ancho, alto), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)


def corregir_perspectiva(gris: Imagen, area_minima: float = 0.4) -> Imagen:
    """Si la foto contiene un documento cuadrilátero que ocupa buena parte del cuadro, lo endereza."""
    bordes = cv2.Canny(cv2.GaussianBlur(gris, (5, 5), 0), 50, 150)
    contornos, _ = cv2.findContours(bordes, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    area_total = gris.shape[0] * gris.shape[1]
    for contorno in sorted(contornos, key=cv2.contourArea, reverse=True)[:5]:
        aproximado = cv2.approxPolyDP(contorno, 0.02 * cv2.arcLength(contorno, True), True)
        if len(aproximado) == 4 and cv2.contourArea(aproximado) >= area_minima * area_total:
            return _enderezar(gris, aproximado.reshape(4, 2).astype(np.float32))
    return gris


def _enderezar(gris: Imagen, esquinas: NDArray[np.float32]) -> Imagen:
    suma, diferencia = esquinas.sum(axis=1), np.diff(esquinas, axis=1).ravel()
    ordenadas = np.array(
        [
            esquinas[np.argmin(suma)],
            esquinas[np.argmin(diferencia)],
            esquinas[np.argmax(suma)],
            esquinas[np.argmax(diferencia)],
        ],
        dtype=np.float32,
    )
    sup_izq, sup_der, inf_der, inf_izq = ordenadas
    ancho = int(max(np.linalg.norm(inf_der - inf_izq), np.linalg.norm(sup_der - sup_izq)))
    alto = int(max(np.linalg.norm(sup_der - inf_der), np.linalg.norm(sup_izq - inf_izq)))
    destino = np.array([[0, 0], [ancho - 1, 0], [ancho - 1, alto - 1], [0, alto - 1]], dtype=np.float32)
    return cv2.warpPerspective(gris, cv2.getPerspectiveTransform(ordenadas, destino), (ancho, alto))
