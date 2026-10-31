"""Metadatos: el editor que guardó el archivo y las revisiones posteriores de un PDF."""

from __future__ import annotations

import io
import re

from PIL import Image

from idp.domain.forense import IndicioForense

EDITORES = (
    "photoshop",
    "gimp",
    "canva",
    "picsart",
    "paint.net",
    "pixlr",
    "snapseed",
    "inkscape",
    "illustrator",
    "ilovepdf",
    "smallpdf",
    "sejda",
    "pdfescape",
    "pdf-xchange",
    "foxit phantompdf",
    "pdffiller",
    "sodapdf",
)


def editor(texto: str | None) -> str | None:
    if not texto:
        return None
    minusculas = texto.lower()
    return next((texto for e in EDITORES if e in minusculas), None)


def analizar_imagen(contenido: bytes) -> list[IndicioForense]:
    try:
        exif = Image.open(io.BytesIO(contenido)).getexif()
    except OSError:
        return []
    software = editor(str(exif.get(305, "")))
    if software:
        return [IndicioForense("metadatos", 0.9, f"Guardado con un editor de imágenes: {software}")]
    return [IndicioForense("metadatos", 0.0, "Sin editor en los metadatos")]


def analizar_pdf(contenido: bytes, productor: str, creador: str) -> list[IndicioForense]:
    indicios = []
    revisiones = len(re.findall(rb"%%EOF", contenido))
    nombre = editor(productor) or editor(creador)
    if nombre:
        indicios.append(
            IndicioForense("metadatos", 0.9, f"Producido o guardado con un editor de PDF: {nombre}")
        )
    if revisiones > 1 and b"/ByteRange" in contenido:
        indicios.append(IndicioForense("metadatos", 0.2, "Revisiones posteriores por una firma electrónica"))
    elif revisiones > 1:
        indicios.append(
            IndicioForense(
                "metadatos", 0.6, f"El PDF tiene {revisiones - 1} revisión(es) posteriores a su creación"
            )
        )
    return indicios or [IndicioForense("metadatos", 0.0, "Sin editor ni revisiones en los metadatos")]
