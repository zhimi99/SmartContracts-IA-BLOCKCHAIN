"""Fraudes del corpus: semánticos (datos falsos bien impresos) y visuales (edición de la imagen).

Un fraude visual se planifica en las coordenadas del lienzo limpio y se aplica de dos maneras:

- sobre la captura (`aplicar_captura`): el falsificador edita el escaneo o la foto. El texto pegado no
  tiene el ruido ni el historial JPEG del resto, que es lo que buscan ELA y el análisis de ruido;
- antes de capturar (`aplicar_limpia`): edita el original y luego lo imprime y escanea, lo que borra casi
  toda huella de píxel. Son los casos difíciles del corpus.

Los fraudes semánticos solo cambian datos antes de imprimir; los detectan las reglas, no el forense.
"""

from __future__ import annotations

import random
from dataclasses import dataclass, replace
from datetime import date, timedelta

import cv2
import numpy as np
from cv2.typing import MatLike
from idp.domain.modelos import TipoDocumento
from PIL import Image, ImageDraw

from idp_ml.sintetico import degradaciones
from idp_ml.sintetico.degradaciones import Captura, ImagenBgr
from idp_ml.sintetico.identidades import (
    NOMBRES_F,
    NOMBRES_M,
    Persona,
    cedula_con_verificador_erroneo,
    generar_cedula,
)
from idp_ml.sintetico.lienzo import FAMILIAS, Caja, Lienzo, Segmento, fuente
from idp_ml.sintetico.plantillas import DatosDocumento, DocumentoRenderizado, dibujar_foto, imprimir

Mascara = MatLike


@dataclass(frozen=True)
class Declarado:
    nombre: str = ""
    identificacion: str = ""


# --- Fraudes semánticos ----------------------------------------------------------------------------


def fraude_semantico(
    datos: DatosDocumento, rng: random.Random, referencia: date
) -> tuple[DatosDocumento, str] | None:
    """Cambia los datos para que el documento, bien impreso, viole una regla verificable."""
    c = dict(datos.campos)
    opciones: list[str] = []
    match datos.tipo:
        case TipoDocumento.CEDULA:
            opciones = ["cedula", "caducada", "menor"]
        case TipoDocumento.CONTRATO_ARRIENDO:
            opciones = ["cedulaArrendador", "cedulaArrendatario", "plazo"]
        case TipoDocumento.ROL_DE_PAGOS:
            opciones = ["cedula"]
        case TipoDocumento.CERTIFICADO_PROPIEDAD:
            opciones = ["cedulaPropietario"]
        case _:
            return None
    eleccion = rng.choice(opciones)
    match eleccion:
        case "caducada":
            c["fechaExpiracion"] = (referencia - timedelta(days=rng.randint(15, 900))).isoformat()
            motivo = "Cédula caducada"
        case "menor":
            nacimiento = referencia - timedelta(days=rng.randint(12, 17) * 365 + rng.randint(0, 300))
            c["fechaNacimiento"] = nacimiento.isoformat()
            motivo = "Titular menor de edad"
        case "plazo":
            inicio = date.fromisoformat(c["fechaInicio"])
            c["fechaFin"] = (inicio - timedelta(days=rng.randint(1, 200))).isoformat()
            motivo = "Fecha de fin anterior al inicio del contrato"
        case campo:
            c[campo] = cedula_con_verificador_erroneo(c[campo], rng)
            motivo = f"Cédula con dígito verificador inválido ({campo})"
    return replace(datos, campos=c), motivo


def suplantacion(datos: DatosDocumento, otra: Persona) -> tuple[Declarado, str] | None:
    """El documento es auténtico pero lo presenta otra persona (datos declarados ajenos)."""
    match datos.tipo:
        case TipoDocumento.CONTRATO_ARRIENDO:
            return None
        case TipoDocumento.PLANILLA_SERVICIOS:
            return Declarado(nombre=otra.nombre_natural), "Suplantación: el titular no es quien declara"
        case _:
            return (
                Declarado(nombre=otra.nombre_natural, identificacion=otra.cedula),
                "Suplantación: documento de otra persona",
            )


def declarado_legitimo(datos: DatosDocumento, rng: random.Random) -> Declarado:
    titular = datos.titular
    match datos.tipo:
        case TipoDocumento.CONTRATO_ARRIENDO:
            return Declarado()
        case TipoDocumento.PLANILLA_SERVICIOS:
            return Declarado(nombre=titular.nombre_natural)
        case _:
            nombre = titular.nombre_natural if rng.random() < 0.5 else titular.nombre_completo
            return Declarado(nombre=nombre, identificacion=titular.cedula)


# --- Fraudes visuales ------------------------------------------------------------------------------


@dataclass(frozen=True)
class EdicionTexto:
    """Tapa un valor con el color del papel y escribe otro encima."""

    descripcion: str
    campos: dict[str, str]
    textos: dict[str, str]
    tapa: Mascara
    alfa: Mascara

    def aplicar_limpia(self, imagen: ImagenBgr) -> ImagenBgr:
        return _componer(imagen, self.tapa, self.alfa, ruido=0.0)

    def aplicar_captura(self, capturada: ImagenBgr, captura: Captura, cuidadosa: bool) -> ImagenBgr:
        tapa = degradaciones.proyectar_mascara(self.tapa, captura)
        alfa = degradaciones.proyectar_mascara(self.alfa, captura)
        if cuidadosa and captura.desenfoque > 0.05:
            alfa = cv2.GaussianBlur(alfa, (0, 0), captura.desenfoque)
        return _componer(capturada, tapa, alfa, ruido=captura.ruido if cuidadosa else 0.0)


@dataclass(frozen=True)
class CopiaMovimiento:
    """Copia una región del mismo documento sobre otro valor del mismo estilo."""

    descripcion: str
    campos: dict[str, str]
    textos: dict[str, str]
    origen: Caja
    destino: Caja

    def aplicar_limpia(self, imagen: ImagenBgr) -> ImagenBgr:
        return _copiar(imagen, self.origen, self.destino)

    def aplicar_captura(self, capturada: ImagenBgr, captura: Captura, cuidadosa: bool) -> ImagenBgr:
        origen = degradaciones.proyectar_caja(self.origen, captura)
        destino = degradaciones.proyectar_caja(self.destino, captura)
        return _copiar(capturada, origen, destino)


@dataclass(frozen=True)
class FotoReemplazada:
    descripcion: str
    campos: dict[str, str]
    textos: dict[str, str]
    nueva: ImagenBgr
    """Lienzo completo con la foto nueva; solo se usa la zona de `mascara`."""
    mascara: Mascara

    def aplicar_limpia(self, imagen: ImagenBgr) -> ImagenBgr:
        m = self.mascara[..., None]
        return (imagen * (1 - m) + self.nueva * m).astype(np.uint8)

    def aplicar_captura(self, capturada: ImagenBgr, captura: Captura, cuidadosa: bool) -> ImagenBgr:
        nueva = degradaciones.geometria(self.nueva, captura)
        if cuidadosa:
            nueva = degradaciones.fotometria(nueva, replace(captura, gradiente=0.0, brillo=0.0))
        m = degradaciones.proyectar_mascara(self.mascara, captura)[..., None]
        return np.clip(capturada * (1 - m) + nueva * m, 0, 255).astype(np.uint8)


Edicion = EdicionTexto | CopiaMovimiento | FotoReemplazada
"""Edición planificada en el lienzo limpio; `campos` y `textos` dicen qué valores quedan impresos."""

_MONTOS = {
    TipoDocumento.CONTRATO_ARRIENDO: "canonMensual",
    TipoDocumento.ROL_DE_PAGOS: "ingresoNeto",
    TipoDocumento.PLANILLA_SERVICIOS: "totalPagar",
}
_FECHAS = {
    TipoDocumento.CEDULA: "fechaExpiracion",
    TipoDocumento.CONTRATO_ARRIENDO: "fechaFin",
    TipoDocumento.CERTIFICADO_PROPIEDAD: "fechaEmision",
    TipoDocumento.PLANILLA_SERVICIOS: "fechaEmision",
}
_NOMBRES = {
    TipoDocumento.CEDULA: "nombreCompleto",
    TipoDocumento.CONTRATO_ARRIENDO: "nombreArrendatario",
    TipoDocumento.ROL_DE_PAGOS: "nombreCompleto",
    TipoDocumento.CERTIFICADO_PROPIEDAD: "nombrePropietario",
    TipoDocumento.PLANILLA_SERVICIOS: "nombreTitular",
}
_CEDULAS = {
    TipoDocumento.CEDULA: "cedula",
    TipoDocumento.CONTRATO_ARRIENDO: "cedulaArrendatario",
    TipoDocumento.ROL_DE_PAGOS: "cedula",
    TipoDocumento.CERTIFICADO_PROPIEDAD: "cedulaPropietario",
}
_COPIAS = {
    TipoDocumento.CEDULA: ("_fechaEmision", "fechaExpiracion"),
    TipoDocumento.CONTRATO_ARRIENDO: ("cedulaArrendatario", "cedulaArrendador"),
    TipoDocumento.ROL_DE_PAGOS: ("_totalIngresos", "ingresoNeto"),
    TipoDocumento.CERTIFICADO_PROPIEDAD: ("_fechaInscripcion", "fechaEmision"),
    TipoDocumento.PLANILLA_SERVICIOS: ("_saldoAnterior", "totalPagar"),
}


def fraude_visual(doc: DocumentoRenderizado, rng: random.Random, referencia: date) -> Edicion:
    """Elige y planifica una edición de la imagen según lo que el tipo de documento permite."""
    tipo = doc.datos.tipo
    opciones = ["nombre"]
    if tipo in _MONTOS:
        opciones += ["monto", "monto"]
    if tipo in _FECHAS:
        opciones += ["fecha"]
    if tipo in _CEDULAS:
        opciones += ["cedula"]
    if _copia_posible(doc):
        opciones += ["copia"]
    if doc.foto is not None:
        opciones += ["foto"]
    match rng.choice(opciones):
        case "monto":
            campo = _MONTOS[tipo]
            actual = float(doc.datos.campos[campo])
            nuevo = f"{actual * rng.uniform(1.4, 2.6):.2f}" if rng.random() < 0.8 else f"{actual * 0.5:.2f}"
            return _editar_texto(doc, campo, nuevo, rng, f"Monto alterado ({campo})")
        case "fecha":
            campo = _FECHAS[tipo]
            original = date.fromisoformat(doc.datos.campos[campo])
            if campo == "fechaEmision":
                nueva = min(referencia - timedelta(days=rng.randint(1, 20)), original + timedelta(days=200))
            else:
                nueva = original + timedelta(days=rng.randint(370, 2000))
            return _editar_texto(doc, campo, nueva.isoformat(), rng, f"Fecha alterada ({campo})")
        case "cedula":
            campo = _CEDULAS[tipo]
            return _editar_texto(doc, campo, generar_cedula(rng), rng, f"Cédula reemplazada ({campo})")
        case "copia":
            return _copia_movimiento(doc)
        case "foto":
            return _reemplazar_foto(doc, rng)
        case _:
            campo = _NOMBRES[tipo]
            return _editar_texto(
                doc, campo, _otro_nombre(doc.datos.campos[campo], rng), rng, f"Nombre alterado ({campo})"
            )


def _otro_nombre(actual: str, rng: random.Random) -> str:
    """Cambia los nombres de pila conservando los apellidos: una edición plausible."""
    partes = actual.split()
    nombres = NOMBRES_F + NOMBRES_M
    reemplazos = {i: rng.choice([n for n in nombres if n != p]) for i, p in enumerate(partes) if p in nombres}
    if not reemplazos:
        reemplazos = {len(partes) - 1: rng.choice(nombres)}
    return " ".join(reemplazos.get(i, p) for i, p in enumerate(partes))


def _segmento(doc: DocumentoRenderizado, campo: str) -> Segmento:
    return next(s for s in doc.lienzo.segmentos.values() if s.campo == campo)


def _editar_texto(
    doc: DocumentoRenderizado, campo: str, nuevo: str, rng: random.Random, descripcion: str
) -> EdicionTexto:
    seg = _segmento(doc, campo)
    impreso = imprimir(doc, campo, nuevo)
    # El falsificador rara vez tiene la fuente exacta: a veces usa otra familia o un tamaño distinto.
    familia, tamano = seg.familia, seg.tamano
    if rng.random() < 0.5:
        familia = rng.choice([f for f in FAMILIAS if f != seg.familia])
    if rng.random() < 0.4:
        tamano += rng.choice((-2, -1, 1, 2))
    capa = Image.new("L", doc.lienzo.imagen.size, 0)
    dibujo = ImageDraw.Draw(capa)
    f = fuente(familia, tamano)
    dibujo.text(seg.origen, impreso, font=f, fill=255)
    x0, y0, x1, y1 = dibujo.textbbox(seg.origen, impreso, font=f)
    tapa = np.zeros((doc.lienzo.alto, doc.lienzo.ancho), np.float32)
    zona = seg.caja.unir(Caja(int(x0), int(y0), int(x1), int(y1))).ampliar(3)
    tapa[max(zona.y0, 0) : zona.y1, max(zona.x0, 0) : zona.x1] = 1.0
    return EdicionTexto(
        f"{descripcion}: «{seg.texto}» → «{impreso}»",
        {campo: nuevo},
        {campo: impreso},
        tapa,
        np.asarray(capa, np.float32) / 255,
    )


def _copia_posible(doc: DocumentoRenderizado) -> bool:
    origen, destino = _COPIAS[doc.datos.tipo]
    try:
        return _segmento(doc, origen).caja.ancho >= _segmento(doc, destino).caja.ancho
    except StopIteration:
        return False


def _copia_movimiento(doc: DocumentoRenderizado) -> CopiaMovimiento:
    campo_origen, campo_destino = _COPIAS[doc.datos.tipo]
    origen, destino = _segmento(doc, campo_origen), _segmento(doc, campo_destino)
    region = origen.caja.ampliar(3)
    centro = (destino.caja.y0 + destino.caja.y1) // 2 - (origen.caja.y0 + origen.caja.y1) // 2
    hacia = Caja(
        destino.caja.x0 - 3, region.y0 + centro, destino.caja.x0 - 3 + region.ancho, region.y1 + centro
    )
    valores = {**doc.datos.campos, **doc.datos.auxiliares}
    return CopiaMovimiento(
        f"Copia-movimiento: «{origen.texto}» copiado sobre {campo_destino} («{destino.texto}»)",
        {campo_destino: valores[campo_origen]},
        {campo_destino: origen.texto},
        region,
        hacia,
    )


def _reemplazar_foto(doc: DocumentoRenderizado, rng: random.Random) -> FotoReemplazada:
    assert doc.foto is not None
    copia = Lienzo(doc.lienzo.ancho, doc.lienzo.alto)
    copia.imagen.paste(doc.lienzo.imagen)
    copia.dibujo = ImageDraw.Draw(copia.imagen)
    dibujar_foto(copia, doc.foto, rng.choice((60, 70, 180, 190)))
    mascara = np.zeros((doc.lienzo.alto, doc.lienzo.ancho), np.float32)
    mascara[doc.foto.y0 : doc.foto.y1 + 1, doc.foto.x0 : doc.foto.x1 + 1] = 1.0
    return FotoReemplazada(
        "Foto reemplazada", {}, {}, cv2.cvtColor(np.asarray(copia.imagen), cv2.COLOR_RGB2BGR), mascara
    )


def _componer(imagen: ImagenBgr, tapa: Mascara, alfa: Mascara, ruido: float) -> ImagenBgr:
    """Rellena la zona con el color del papel de alrededor y escribe el texto con el color de la tinta."""
    zona = tapa > 0.5
    if not zona.any():
        return imagen.copy()
    anillo = cv2.dilate(zona.astype(np.uint8), np.ones((9, 9), np.uint8)).astype(bool) & ~zona
    papel = np.median(imagen[anillo], axis=0) if anillo.any() else np.array([255, 255, 255])
    tinta = np.percentile(imagen[zona].reshape(-1, 3), 3, axis=0)
    salida: MatLike = imagen.astype(np.float32)
    t = tapa[..., None]
    salida = salida * (1 - t) + papel * t
    if ruido:
        salida += np.random.default_rng(int(tapa.sum()) % 2**31).normal(0, ruido, salida.shape) * t
    a = alfa[..., None]
    salida = salida * (1 - a) + tinta * a
    compuesta: MatLike = np.clip(salida, 0, 255).astype(np.uint8)
    return compuesta


def _copiar(imagen: ImagenBgr, origen: Caja, destino: Caja) -> ImagenBgr:
    alto, ancho = imagen.shape[:2]
    w, h = min(origen.ancho, destino.ancho), min(origen.alto, destino.alto)
    sx, sy, dx, dy = origen.x0, origen.y0, destino.x0, destino.y0
    if min(sx, sy, dx, dy) < 0 or max(sx, dx) + w > ancho or max(sy, dy) + h > alto:
        return imagen.copy()
    salida = imagen.copy()
    salida[dy : dy + h, dx : dx + w] = imagen[sy : sy + h, sx : sx + w]
    return salida
