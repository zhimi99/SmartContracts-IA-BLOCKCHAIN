"""Simulación de la captura: escaneo, foto de celular o archivo digital, con su geometría y su ruido.

Toda la geometría se resume en una homografía, de modo que las cajas del lienzo (y las ediciones de un
fraude) se proyectan a la imagen final con la misma matriz.
"""

from __future__ import annotations

import random
from dataclasses import dataclass
from typing import Literal

import cv2
import numpy as np
from cv2.typing import MatLike
from numpy.typing import NDArray

from idp_ml.sintetico.lienzo import Caja

Matriz = NDArray[np.float64]
ImagenBgr = MatLike
Modo = Literal["digital", "escaneo", "foto"]


@dataclass(frozen=True)
class Captura:
    modo: Modo
    matriz: Matriz
    tamano: tuple[int, int]
    """Ancho y alto de la imagen capturada."""
    fondo: tuple[int, int, int]
    ruido: float
    desenfoque: float
    brillo: float
    contraste: float
    gradiente: float
    calidad_jpeg: int
    semilla: int


def muestrear(rng: random.Random, ancho: int, alto: int, modo: Modo, ilegible: bool = False) -> Captura:
    semilla = rng.randrange(2**31)
    if modo == "digital":
        matriz = np.eye(3)
        tamano = (ancho, alto)
        fondo = (255, 255, 255)
        ruido, desenfoque, gradiente = 0.0, 0.0, 0.0
        brillo, contraste = 0.0, 1.0
        calidad = rng.randint(88, 96)
    elif modo == "escaneo":
        margen = rng.randint(10, 40)
        angulo = rng.uniform(-1.8, 1.8)
        escala = rng.uniform(0.92, 1.0)
        centro = (ancho / 2, alto / 2)
        afin = cv2.getRotationMatrix2D(centro, angulo, escala)
        afin[:, 2] += np.array([margen + rng.uniform(-8, 8), margen + rng.uniform(-8, 8)])
        matriz = np.vstack([afin, [0, 0, 1]])
        tamano = (ancho + 2 * margen, alto + 2 * margen)
        gris = rng.randint(225, 250)
        fondo = (gris, gris, gris)
        ruido, desenfoque, gradiente = rng.uniform(2, 6), rng.uniform(0.0, 0.8), rng.uniform(0, 12)
        brillo, contraste = rng.uniform(-10, 8), rng.uniform(0.88, 1.05)
        calidad = rng.randint(72, 92)
    else:
        lado = max(ancho, alto)
        salida = (round(lado * 1.25), round(lado * 0.95)) if ancho > alto else (round(lado * 0.8), lado)
        sx, sy = salida
        ocupacion = rng.uniform(0.62, 0.82)
        w, h = ancho * ocupacion * min(sx / ancho, sy / alto), alto * ocupacion * min(sx / ancho, sy / alto)
        cx, cy = sx / 2 + rng.uniform(-0.05, 0.05) * sx, sy / 2 + rng.uniform(-0.05, 0.05) * sy
        esquinas = np.array(
            [
                [cx - w / 2, cy - h / 2],
                [cx + w / 2, cy - h / 2],
                [cx + w / 2, cy + h / 2],
                [cx - w / 2, cy + h / 2],
            ]
        )
        esquinas += np.array(
            [[rng.uniform(-1, 1) * 0.045 * w, rng.uniform(-1, 1) * 0.045 * h] for _ in range(4)]
        )
        origen = np.array([[0, 0], [ancho, 0], [ancho, alto], [0, alto]], dtype=np.float32)
        matriz = cv2.getPerspectiveTransform(origen, esquinas.astype(np.float32)).astype(np.float64)
        tamano = (sx, sy)
        fondo = (rng.randint(40, 140), rng.randint(40, 120), rng.randint(30, 110))
        ruido, desenfoque, gradiente = rng.uniform(3, 8), rng.uniform(0.3, 1.2), rng.uniform(10, 35)
        brillo, contraste = rng.uniform(-18, 12), rng.uniform(0.8, 1.0)
        calidad = rng.randint(70, 90)
    if ilegible:
        desenfoque = rng.uniform(3.5, 6.0)
        contraste = rng.uniform(0.25, 0.45)
        ruido = max(ruido, rng.uniform(10, 18))
        calidad = rng.randint(25, 45)
    return Captura(
        modo, matriz, tamano, fondo, ruido, desenfoque, brillo, contraste, gradiente, calidad, semilla
    )


def geometria(imagen: ImagenBgr, captura: Captura, interpolacion: int = cv2.INTER_LINEAR) -> ImagenBgr:
    if captura.modo == "digital":
        return imagen.copy()
    fondo = _fondo(captura)
    proyectada = cv2.warpPerspective(
        imagen, captura.matriz, captura.tamano, flags=interpolacion, borderValue=(0, 0, 0)
    )
    mascara = cv2.warpPerspective(
        np.full(imagen.shape[:2], 255, np.uint8), captura.matriz, captura.tamano, flags=cv2.INTER_LINEAR
    )
    alfa = (mascara.astype(np.float32) / 255)[..., None]
    return np.clip(proyectada * alfa + fondo * (1 - alfa), 0, 255).astype(np.uint8)


def proyectar_mascara(mascara: MatLike, captura: Captura) -> MatLike:
    if captura.modo == "digital":
        return mascara.copy()
    return cv2.warpPerspective(mascara, captura.matriz, captura.tamano, flags=cv2.INTER_LINEAR)


def fotometria(imagen: ImagenBgr, captura: Captura) -> ImagenBgr:
    if captura.modo == "digital" and captura.contraste == 1.0:
        return imagen.copy()
    gen = np.random.default_rng(captura.semilla)
    img: MatLike = imagen.astype(np.float32)
    img = (img - 128) * captura.contraste + 128 + captura.brillo
    if captura.gradiente:
        alto, ancho = img.shape[:2]
        angulo = gen.uniform(0, 2 * np.pi)
        xs, ys = np.meshgrid(np.linspace(-1, 1, ancho), np.linspace(-1, 1, alto))
        img -= (captura.gradiente * (np.cos(angulo) * xs + np.sin(angulo) * ys))[..., None]
    if captura.desenfoque > 0.05:
        img = cv2.GaussianBlur(img, (0, 0), captura.desenfoque)
    if captura.ruido:
        img += gen.normal(0, captura.ruido, img.shape).astype(np.float32)
    return np.clip(img, 0, 255).astype(np.uint8)


def capturar(imagen: ImagenBgr, captura: Captura) -> ImagenBgr:
    """Geometría, fotometría y la primera compresión JPEG del archivo capturado."""
    return jpeg(fotometria(geometria(imagen, captura), captura), captura.calidad_jpeg)


def jpeg(imagen: ImagenBgr, calidad: int) -> ImagenBgr:
    ok, buffer = cv2.imencode(".jpg", imagen, [cv2.IMWRITE_JPEG_QUALITY, calidad])
    if not ok:
        raise RuntimeError("No se pudo comprimir la imagen")
    decodificada = cv2.imdecode(buffer, cv2.IMREAD_COLOR)
    if decodificada is None:
        raise RuntimeError("No se pudo descomprimir la imagen")
    return decodificada


def proyectar_caja(caja: Caja, captura: Captura) -> Caja:
    if captura.modo == "digital":
        return caja
    puntos = np.array(
        [[[caja.x0, caja.y0], [caja.x1, caja.y0], [caja.x1, caja.y1], [caja.x0, caja.y1]]], dtype=np.float64
    )
    proyectados = cv2.perspectiveTransform(puntos, captura.matriz)[0]
    x0, y0 = np.floor(proyectados.min(axis=0)).astype(int)
    x1, y1 = np.ceil(proyectados.max(axis=0)).astype(int)
    return Caja(int(x0), int(y0), int(x1), int(y1))


def _fondo(captura: Captura) -> MatLike:
    ancho, alto = captura.tamano
    base = np.array(captura.fondo, dtype=np.float32)
    if captura.modo != "foto":
        return np.broadcast_to(base, (alto, ancho, 3)).astype(np.float32)
    # Textura de mesa: ruido de baja frecuencia estirado en una dirección.
    gen = np.random.default_rng(captura.semilla + 1)
    textura = cv2.resize(gen.normal(0, 1, (max(alto // 40, 2), max(ancho // 6, 2))), (ancho, alto))
    textura = cv2.GaussianBlur(textura.astype(np.float32), (0, 0), 3)
    fondo: MatLike = np.clip(base + textura[..., None] * 18, 0, 255).astype(np.float32)
    return fondo
