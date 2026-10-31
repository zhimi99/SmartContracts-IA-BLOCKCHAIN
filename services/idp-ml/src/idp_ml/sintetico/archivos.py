"""Escritura del archivo final (JPEG, PNG o PDF) con los metadatos que dejaría cada herramienta.

Un documento editado suele delatarse en sus metadatos: el campo `Software` del EXIF o el `Producer` del
PDF nombran al editor, y una edición con un editor de PDF agrega una actualización incremental (otro
`%%EOF`). El corpus marca así solo una parte de los fraudes, para no premiar a un detector que mire solo
los metadatos.
"""

from __future__ import annotations

import io
import re
from datetime import datetime

import cv2
from PIL import Image

from idp_ml.sintetico.degradaciones import ImagenBgr

EDITORES_IMAGEN = ("Adobe Photoshop 26.1 (Windows)", "GIMP 3.0.4", "Canva", "PicsArt Photo Studio")
EDITORES_PDF = ("iLovePDF", "Smallpdf.com", "Sejda PDF Desktop", "PDF-XChange Editor 10.4")
CAMARAS = (
    ("samsung", "SM-A546E"),
    ("Xiaomi", "Redmi Note 13"),
    ("Apple", "iPhone 13"),
    ("motorola", "moto g84"),
)
PRODUCTORES_LEGITIMOS = ("BEMANI Facturación 3.2", "Microsoft® Word 2021", "HP Scan", "Epson Scan 2")


def jpeg(
    imagen: ImagenBgr, calidad: int, software: str | None = None, camara: tuple[str, str] | None = None
) -> bytes:
    pil = Image.fromarray(cv2.cvtColor(imagen, cv2.COLOR_BGR2RGB))
    exif = Image.Exif()
    if camara:
        exif[271], exif[272] = camara
    if software:
        exif[305] = software
    salida = io.BytesIO()
    pil.save(salida, "JPEG", quality=calidad, exif=exif.tobytes() if len(exif) else b"")
    return salida.getvalue()


def png(imagen: ImagenBgr) -> bytes:
    ok, buffer = cv2.imencode(".png", imagen)
    if not ok:
        raise RuntimeError("No se pudo codificar PNG")
    return buffer.tobytes()


def pdf(imagen: ImagenBgr, productor: str, creado: datetime, calidad: int = 85) -> bytes:
    pil = Image.fromarray(cv2.cvtColor(imagen, cv2.COLOR_BGR2RGB))
    salida = io.BytesIO()
    pil.save(
        salida,
        "PDF",
        resolution=150,
        quality=calidad,
        producer=productor,
        creator=productor,
        creationDate=creado.utctimetuple(),
        modDate=creado.utctimetuple(),
    )
    return salida.getvalue()


def actualizacion_incremental(contenido: bytes, productor: str, modificado: datetime) -> bytes:
    """Agrega una revisión que reemplaza el diccionario `Info`, como hace un editor al guardar."""
    tamano = int(_buscar(rb"/Size\s+(\d+)", contenido))
    raiz = _buscar(rb"/Root\s+(\d+\s+\d+\s+R)", contenido)
    anterior = int(re.findall(rb"startxref\s+(\d+)", contenido)[-1])
    fecha = modificado.strftime("D:%Y%m%d%H%M%S")
    cuerpo = contenido if contenido.endswith(b"\n") else contenido + b"\n"
    objeto = f"{tamano} 0 obj\n<< /Producer ({productor}) /ModDate ({fecha}) >>\nendobj\n".encode()
    desplazamiento_xref = len(cuerpo) + len(objeto)
    xref = (
        f"xref\n0 1\n0000000000 65535 f \n{tamano} 1\n{len(cuerpo):010d} 00000 n \n"
        f"trailer\n<< /Size {tamano + 1} /Root {raiz.decode()} /Info {tamano} 0 R /Prev {anterior} >>\n"
        f"startxref\n{desplazamiento_xref}\n%%EOF\n"
    ).encode()
    return cuerpo + objeto + xref


def _buscar(patron: bytes, contenido: bytes) -> bytes:
    coincidencias = re.findall(patron, contenido)
    if not coincidencias:
        raise ValueError(f"PDF sin {patron!r}")
    valor: bytes = coincidencias[-1]
    return valor
