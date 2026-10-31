"""Lienzo que dibuja texto palabra por palabra y recuerda la caja y el campo de cada una.

Las cajas sirven para tres cosas: anotar el corpus (Label Studio y etiquetas BIO del NER), saber dónde
editar un campo al fabricar un fraude y medir el OCR contra el texto exacto que se imprimió.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from functools import cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

Color = tuple[int, int, int]
NEGRO: Color = (20, 20, 24)
GRIS: Color = (95, 95, 100)
BLANCO: Color = (255, 255, 255)
PUNTUACION = ",.;:)"

_DIRECTORIOS_FUENTES = (
    "/usr/share/fonts/truetype/dejavu",
    "/usr/share/fonts/truetype/liberation",
    "/usr/share/fonts/truetype/liberation2",
    "/usr/share/fonts/dejavu",
    "/Library/Fonts",
    "C:/Windows/Fonts",
)
_FAMILIAS: dict[str, tuple[str, ...]] = {
    "sans": ("DejaVuSans.ttf", "LiberationSans-Regular.ttf", "Arial.ttf"),
    "sans-negrita": ("DejaVuSans-Bold.ttf", "LiberationSans-Bold.ttf", "Arial Bold.ttf"),
    "serif": ("DejaVuSerif.ttf", "LiberationSerif-Regular.ttf", "Times New Roman.ttf"),
    "serif-negrita": ("DejaVuSerif-Bold.ttf", "LiberationSerif-Bold.ttf", "Times New Roman Bold.ttf"),
    "mono": ("DejaVuSansMono.ttf", "LiberationMono-Regular.ttf", "Courier New.ttf"),
    "condensada": ("DejaVuSansCondensed.ttf", "LiberationSansNarrow-Regular.ttf", "Arial Narrow.ttf"),
}
FAMILIAS = tuple(_FAMILIAS)


@cache
def ruta_fuente(familia: str) -> str | None:
    """Busca la familia en `IDP_ML_FUENTES` y en los directorios habituales del sistema."""
    directorios = [os.environ["IDP_ML_FUENTES"]] if os.environ.get("IDP_ML_FUENTES") else []
    for directorio in [*directorios, *_DIRECTORIOS_FUENTES]:
        for nombre in _FAMILIAS[familia]:
            ruta = Path(directorio) / nombre
            if ruta.is_file():
                return str(ruta)
    return None


@cache
def fuente(familia: str, tamano: int) -> ImageFont.FreeTypeFont:
    ruta = ruta_fuente(familia)
    if ruta is None:
        # Pillow trae una fuente FreeType mínima: el corpus sigue siendo generable, con menos variedad.
        return ImageFont.load_default(size=tamano)  # type: ignore[return-value]
    return ImageFont.truetype(ruta, tamano)


@dataclass(frozen=True)
class Caja:
    x0: int
    y0: int
    x1: int
    y1: int

    def unir(self, otra: Caja) -> Caja:
        return Caja(
            min(self.x0, otra.x0), min(self.y0, otra.y0), max(self.x1, otra.x1), max(self.y1, otra.y1)
        )

    def ampliar(self, margen: int) -> Caja:
        return Caja(self.x0 - margen, self.y0 - margen, self.x1 + margen, self.y1 + margen)

    @property
    def ancho(self) -> int:
        return self.x1 - self.x0

    @property
    def alto(self) -> int:
        return self.y1 - self.y0


@dataclass(frozen=True)
class Palabra:
    texto: str
    caja: Caja
    campo: str | None = None
    segmento: int = -1
    """Identificador de la ocurrencia del campo: las palabras de un mismo valor comparten segmento."""


@dataclass(frozen=True)
class Segmento:
    """Una ocurrencia impresa de un campo, con lo necesario para volver a escribirla encima."""

    id: int
    campo: str
    texto: str
    caja: Caja
    origen: tuple[int, int]
    familia: str
    tamano: int
    color: Color


@dataclass
class Lienzo:
    ancho: int
    alto: int
    fondo: Color = BLANCO
    palabras: list[Palabra] = field(default_factory=list)
    segmentos: dict[int, Segmento] = field(default_factory=dict)

    def __post_init__(self) -> None:
        self.imagen = Image.new("RGB", (self.ancho, self.alto), self.fondo)
        self.dibujo = ImageDraw.Draw(self.imagen)

    def texto(
        self,
        x: int,
        y: int,
        texto: str,
        familia: str = "sans",
        tamano: int = 22,
        campo: str | None = None,
        color: Color = NEGRO,
    ) -> Caja:
        """Dibuja una línea y devuelve su caja. Si `campo` está presente, la registra como segmento."""
        f = fuente(familia, tamano)
        segmento = len(self.segmentos) if campo else -1
        espacio = f.getlength(" ")
        cursor = float(x)
        total: Caja | None = None
        for palabra in texto.split():
            x0, y0, x1, y1 = self.dibujo.textbbox((cursor, y), palabra, font=f)
            self.dibujo.text((cursor, y), palabra, font=f, fill=color)
            caja = Caja(int(x0), int(y0), int(x1) + 1, int(y1) + 1)
            self.palabras.append(Palabra(palabra, caja, campo, segmento))
            total = caja if total is None else total.unir(caja)
            cursor += f.getlength(palabra) + espacio
        if total is None:
            total = Caja(x, y, x, y + tamano)
        if campo:
            self.segmentos[segmento] = Segmento(segmento, campo, texto, total, (x, y), familia, tamano, color)
        return total

    def parrafo(
        self,
        x: int,
        y: int,
        ancho: int,
        partes: list[tuple[str, str | None]],
        familia: str = "serif",
        tamano: int = 22,
        interlineado: float = 1.45,
    ) -> int:
        """Texto justificado a la izquierda con partes que pueden ser campos; devuelve la `y` final.

        Un campo no se corta entre líneas, para que su ocurrencia sea una sola caja editable.
        """
        f = fuente(familia, tamano)
        espacio = f.getlength(" ")
        alto_linea = round(tamano * interlineado)
        cursor_x, cursor_y = float(x), y
        for texto, campo in partes:
            unidades = [texto] if campo else texto.split()
            for unidad in unidades:
                puntuacion = unidad[0] in PUNTUACION and cursor_x > x
                if puntuacion:
                    cursor_x -= espacio  # la puntuación va pegada a la palabra anterior y nunca abre línea
                largo = f.getlength(unidad)
                if not puntuacion and cursor_x > x and cursor_x + largo > x + ancho:
                    cursor_x, cursor_y = float(x), cursor_y + alto_linea
                caja = self.texto(round(cursor_x), cursor_y, unidad, familia, tamano, campo)
                cursor_x = caja.x1 + espacio if caja.ancho else cursor_x + largo + espacio
        return cursor_y + alto_linea

    def linea(self, x0: int, y0: int, x1: int, y1: int, color: Color = GRIS, grosor: int = 2) -> None:
        self.dibujo.line((x0, y0, x1, y1), fill=color, width=grosor)

    def rectangulo(
        self, caja: Caja, borde: Color | None = GRIS, relleno: Color | None = None, grosor: int = 2
    ) -> None:
        self.dibujo.rectangle((caja.x0, caja.y0, caja.x1, caja.y1), outline=borde, fill=relleno, width=grosor)


def texto_plano(palabras: list[Palabra]) -> str:
    """Texto impreso en orden de lectura (por líneas), referencia para medir el CER del OCR."""
    return texto_y_entidades(palabras)[0]


def texto_y_entidades(palabras: list[Palabra]) -> tuple[str, list[tuple[int, int, str]]]:
    """Texto en orden de lectura y los tramos `(inicio, fin, campo)` de cada valor impreso (para el NER).

    Una palabra va en la línea abierta si su centro cae cerca del centro de la línea, con una tolerancia
    según la altura de la línea (una coma o un punto son mucho más bajos que el texto). La puntuación se
    pega a la palabra anterior, como está impresa. Un tramo es una racha de palabras del mismo campo en
    una línea; los campos auxiliares (`_…`) no forman tramos.
    """
    lineas: list[list[Palabra]] = []
    for palabra in sorted(palabras, key=lambda p: ((p.caja.y0 + p.caja.y1) / 2, p.caja.x0)):
        centro = (palabra.caja.y0 + palabra.caja.y1) / 2
        if lineas:
            alto = max(palabra.caja.alto, max(p.caja.alto for p in lineas[-1]))
            if abs(centro - _centro(lineas[-1])) < alto * 0.6:
                lineas[-1].append(palabra)
                continue
        lineas.append([palabra])
    texto = ""
    tramos: list[tuple[int, int, str]] = []
    for numero, fila in enumerate(lineas):
        if numero:
            texto += "\n"
        inicio_linea = len(texto)
        anterior: str | None = None
        for palabra in sorted(fila, key=lambda p: p.caja.x0):
            pegada = palabra.texto[0] in PUNTUACION and len(texto) > inicio_linea
            if len(texto) > inicio_linea and not pegada:
                texto += " "
            inicio = len(texto)
            texto += palabra.texto
            campo = palabra.campo if palabra.campo and not palabra.campo.startswith("_") else None
            if campo and campo == anterior and not pegada:
                tramos[-1] = (tramos[-1][0], len(texto), campo)
            elif campo and not pegada:
                tramos.append((inicio, len(texto), campo))
            anterior = campo if not pegada else anterior
    return texto, tramos


def repartir(texto: str, caja: Caja) -> list[tuple[str, Caja]]:
    """Reparte las palabras de un texto en una caja en proporción a su largo (texto reescrito encima)."""
    palabras = texto.split()
    total = sum(len(p) for p in palabras) + len(palabras) - 1
    resultado, cursor = [], float(caja.x0)
    for palabra in palabras:
        ancho = caja.ancho * len(palabra) / max(total, 1)
        resultado.append((palabra, Caja(round(cursor), caja.y0, round(cursor + ancho), caja.y1)))
        cursor += ancho + caja.ancho / max(total, 1)
    return resultado


def _centro(fila: list[Palabra]) -> float:
    return sum((p.caja.y0 + p.caja.y1) / 2 for p in fila) / len(fila)
