"""Documentos de las 30 pruebas funcionales F-01..F-30 (sección 5.3.6 de la tesis).

Cada documento es sintético, nuevo (semilla distinta de la del corpus) y aplica una sola variación controlada
de imagen o una alteración conocida. La salida es una carpeta con un archivo por caso y `casos.json`, que el
ejecutor `infra/local/pruebas-funcionales.mjs` sube a la pila completa.

    uv run idp-ml funcionales --salida /tmp/funcionales [--semilla 20261209] [--referencia 2026-12-09]

Ningún caso usa documentos ni datos de personas reales.
"""

from __future__ import annotations

import json
import random
from collections.abc import Callable
from dataclasses import asdict, dataclass, replace
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from idp.domain.modelos import TipoDocumento

from idp_ml.sintetico import archivos, degradaciones
from idp_ml.sintetico.alteraciones import (
    Declarado,
    Edicion,
    _copia_movimiento,
    _editar_texto,
    _otro_nombre,
    _reemplazar_foto,
    declarado_legitimo,
    suplantacion,
)
from idp_ml.sintetico.degradaciones import Captura, ImagenBgr, Modo
from idp_ml.sintetico.identidades import cedula_con_verificador_erroneo, generar_persona
from idp_ml.sintetico.plantillas import DatosDocumento, DocumentoRenderizado, generar_datos, renderizar

SEMILLA = 20261209
APROBADO, REVISION, RECHAZADO = "APROBADO", "REVISION_HUMANA", "RECHAZADO"


@dataclass(frozen=True)
class Caso:
    id: str
    descripcion: str
    tipo: str
    """Tipo que se declara al subir (el F-28 declara CEDULA para un rol de pagos)."""
    esperado: list[str]
    esperado_texto: str
    limitacion_conocida: bool
    archivo: str
    nombre_declarado: str
    identificacion_declarada: str


@dataclass
class Plan:
    """Receta de un caso: qué se renderiza y cómo se captura."""

    tipo: TipoDocumento
    modo: Modo = "foto"
    formato: str = "jpg"
    ajustes: dict[str, Any] | None = None
    """Campos de `Captura` que se fijan (desenfoque, ruido, brillo, contraste, gradiente, calidad_jpeg)."""
    datos: Callable[[DatosDocumento, random.Random, date], DatosDocumento] | None = None
    edicion: Callable[[DocumentoRenderizado, random.Random], Edicion] | None = None
    lavado: bool = False
    post: Callable[[ImagenBgr], ImagenBgr] | None = None
    ilegible: bool = False
    declarado: Callable[[DatosDocumento, random.Random, date], Declarado] | None = None


# --- Variaciones de imagen -----------------------------------------------------------------------------


def _rotar(grados: float, fondo: int = 236) -> Callable[[ImagenBgr], ImagenBgr]:
    def aplicar(img: ImagenBgr) -> ImagenBgr:
        alto, ancho = img.shape[:2]
        m = cv2.getRotationMatrix2D((ancho / 2, alto / 2), grados, 1.0)
        cos, sen = abs(m[0, 0]), abs(m[0, 1])
        nw, nh = int(alto * sen + ancho * cos), int(alto * cos + ancho * sen)
        m[0, 2] += nw / 2 - ancho / 2
        m[1, 2] += nh / 2 - alto / 2
        return cv2.warpAffine(img, m, (nw, nh), borderValue=(fondo, fondo, fondo))

    return aplicar


def _reducir(factor: float) -> Callable[[ImagenBgr], ImagenBgr]:
    def aplicar(img: ImagenBgr) -> ImagenBgr:
        alto, ancho = img.shape[:2]
        return cv2.resize(img, (round(ancho * factor), round(alto * factor)), interpolation=cv2.INTER_AREA)

    return aplicar


def _recortar_pie(fraccion: float) -> Callable[[ImagenBgr], ImagenBgr]:
    def aplicar(img: ImagenBgr) -> ImagenBgr:
        return img[: round(img.shape[0] * (1 - fraccion)), :].copy()

    return aplicar


# --- Alteraciones de datos -----------------------------------------------------------------------------


def _verificador(d: DatosDocumento, rng: random.Random, ref: date) -> DatosDocumento:
    return replace(d, campos={**d.campos, "cedula": cedula_con_verificador_erroneo(d.campos["cedula"], rng)})


def _caducada(d: DatosDocumento, rng: random.Random, ref: date) -> DatosDocumento:
    return replace(d, campos={**d.campos, "fechaExpiracion": (ref - timedelta(days=210)).isoformat()})


def _menor(d: DatosDocumento, rng: random.Random, ref: date) -> DatosDocumento:
    return replace(
        d, campos={**d.campos, "fechaNacimiento": (ref - timedelta(days=15 * 365 + 40)).isoformat()}
    )


def _plazo_invertido(d: DatosDocumento, rng: random.Random, ref: date) -> DatosDocumento:
    inicio = date.fromisoformat(d.campos["fechaInicio"])
    return replace(d, campos={**d.campos, "fechaFin": (inicio - timedelta(days=90)).isoformat()})


def _nombre_editado(doc: DocumentoRenderizado, rng: random.Random) -> Edicion:
    campo = "nombreCompleto"
    nuevo = _otro_nombre(doc.datos.campos[campo], rng)
    return _editar_texto(doc, campo, nuevo, rng, f"Nombre alterado ({campo})")


def _sueldo_editado(doc: DocumentoRenderizado, rng: random.Random) -> Edicion:
    actual = float(doc.datos.campos["ingresoNeto"])
    return _editar_texto(doc, "ingresoNeto", f"{actual * 1.8:.2f}", rng, "Monto alterado (ingresoNeto)")


def _otra_persona(d: DatosDocumento, rng: random.Random, ref: date) -> Declarado:
    s = suplantacion(d, generar_persona(rng, ref))
    assert s is not None
    return s[0]


C, R = TipoDocumento.CEDULA, TipoDocumento.ROL_DE_PAGOS
NITIDA = {
    "ruido": 2.0,
    "desenfoque": 0.2,
    "brillo": 0.0,
    "contraste": 0.96,
    "gradiente": 6.0,
    "calidad_jpeg": 92,
}

# id, descripción, tipo declarado, esperado, texto esperado, limitación conocida, plan
CASOS: list[tuple[str, str, str, list[str], str, bool, Plan]] = [
    (
        "F-01",
        "Cédula válida, foto nítida (control)",
        "CEDULA",
        [APROBADO],
        "Aprobado",
        False,
        Plan(C, ajustes=NITIDA),
    ),
    (
        "F-02",
        "Cédula válida, rotación leve (5°)",
        "CEDULA",
        [APROBADO],
        "Aprobado",
        False,
        Plan(C, modo="escaneo", ajustes={"desenfoque": 0.3}, post=_rotar(5)),
    ),
    (
        "F-03",
        "Cédula válida, perspectiva de foto de celular",
        "CEDULA",
        [APROBADO],
        "Aprobado",
        False,
        Plan(C),
    ),
    (
        "F-04",
        "Cédula válida, desenfoque leve",
        "CEDULA",
        [APROBADO],
        "Aprobado",
        False,
        Plan(C, ajustes={**NITIDA, "desenfoque": 1.6}),
    ),
    (
        "F-05",
        "Cédula válida, ruido y poca luz",
        "CEDULA",
        [APROBADO, REVISION],
        "Aprobado o revisión",
        False,
        Plan(C, ajustes={**NITIDA, "ruido": 13.0, "brillo": -48.0, "contraste": 0.7}),
    ),
    (
        "F-06",
        "Cédula válida, compresión JPEG fuerte",
        "CEDULA",
        [APROBADO, REVISION],
        "Aprobado o revisión",
        False,
        Plan(C, ajustes={**NITIDA, "calidad_jpeg": 15}),
    ),
    (
        "F-07",
        "Cédula válida, baja resolución",
        "CEDULA",
        [REVISION],
        "Revisión humana",
        False,
        Plan(C, ajustes=NITIDA, post=_reducir(0.22)),
    ),
    (
        "F-08",
        "Cédula válida, desenfoque fuerte (ilegible)",
        "CEDULA",
        [REVISION],
        "Revisión humana",
        False,
        Plan(C, ilegible=True),
    ),
    (
        "F-09",
        "Rol de pagos válido, PDF digital",
        "ROL_DE_PAGOS",
        [APROBADO],
        "Aprobado",
        False,
        Plan(R, modo="digital", formato="pdf"),
    ),
    (
        "F-10",
        "Rol de pagos válido, escaneo",
        "ROL_DE_PAGOS",
        [APROBADO],
        "Aprobado",
        False,
        Plan(R, modo="escaneo", formato="pdf"),
    ),
    (
        "F-11",
        "Rol de pagos válido, escaneo inclinado",
        "ROL_DE_PAGOS",
        [APROBADO],
        "Aprobado",
        False,
        Plan(R, modo="escaneo", formato="pdf", post=_rotar(4)),
    ),
    (
        "F-12",
        "Rol de pagos válido, foto con sombra",
        "ROL_DE_PAGOS",
        [APROBADO, REVISION],
        "Aprobado o revisión",
        False,
        Plan(R, ajustes={"gradiente": 70.0, "brillo": -12.0}),
    ),
    (
        "F-13",
        "Rol de pagos válido, recortado (falta el pie)",
        "ROL_DE_PAGOS",
        [REVISION],
        "Revisión humana",
        False,
        Plan(R, modo="escaneo", post=_recortar_pie(0.4)),
    ),
    (
        "F-14",
        "Rol de pagos ilegible",
        "ROL_DE_PAGOS",
        [REVISION],
        "Revisión humana",
        False,
        Plan(R, modo="escaneo", ilegible=True),
    ),
    (
        "F-15",
        "Contrato de arriendo válido, PDF digital",
        "CONTRATO_ARRIENDO",
        [APROBADO],
        "Aprobado",
        False,
        Plan(TipoDocumento.CONTRATO_ARRIENDO, modo="digital", formato="pdf"),
    ),
    (
        "F-16",
        "Certificado de propiedad válido, escaneo",
        "CERTIFICADO_PROPIEDAD",
        [APROBADO],
        "Aprobado",
        False,
        Plan(TipoDocumento.CERTIFICADO_PROPIEDAD, modo="escaneo", formato="pdf"),
    ),
    (
        "F-17",
        "Planilla de servicios válida, foto",
        "PLANILLA_SERVICIOS",
        [APROBADO, REVISION],
        "Aprobado o revisión",
        False,
        Plan(TipoDocumento.PLANILLA_SERVICIOS),
    ),
    (
        "F-18",
        "Cédula válida, escaneada en PDF",
        "CEDULA",
        [APROBADO, REVISION],
        "Aprobado o revisión",
        False,
        Plan(C, modo="escaneo", formato="pdf"),
    ),
    (
        "F-19",
        "Cédula con dígito verificador inválido",
        "CEDULA",
        [RECHAZADO],
        "Rechazado",
        False,
        Plan(C, ajustes=NITIDA, datos=_verificador),
    ),
    (
        "F-20",
        "Cédula caducada",
        "CEDULA",
        [RECHAZADO],
        "Rechazado",
        False,
        Plan(C, ajustes=NITIDA, datos=_caducada),
    ),
    (
        "F-21",
        "Cédula de una persona menor de edad",
        "CEDULA",
        [RECHAZADO],
        "Rechazado",
        False,
        Plan(C, ajustes=NITIDA, datos=_menor),
    ),
    (
        "F-22",
        "Contrato con fecha de fin anterior al inicio",
        "CONTRATO_ARRIENDO",
        [RECHAZADO],
        "Rechazado",
        False,
        Plan(TipoDocumento.CONTRATO_ARRIENDO, modo="digital", formato="pdf", datos=_plazo_invertido),
    ),
    (
        "F-23",
        "Cédula con el nombre editado sobre la imagen",
        "CEDULA",
        [RECHAZADO, REVISION],
        "Rechazado o revisión",
        False,
        Plan(C, ajustes=NITIDA, edicion=_nombre_editado),
    ),
    (
        "F-24",
        "Rol de pagos con el sueldo editado sobre la imagen",
        "ROL_DE_PAGOS",
        [RECHAZADO, REVISION],
        "Rechazado o revisión",
        False,
        Plan(R, modo="escaneo", edicion=_sueldo_editado),
    ),
    (
        "F-25",
        "Cédula con copia y movimiento de una región",
        "CEDULA",
        [RECHAZADO, REVISION],
        "Rechazado o revisión",
        False,
        Plan(C, ajustes=NITIDA, edicion=lambda d, r: _copia_movimiento(d)),
    ),
    (
        "F-26",
        "Cédula con la foto reemplazada",
        "CEDULA",
        [RECHAZADO, REVISION],
        "Rechazado o revisión (limitación conocida)",
        True,
        Plan(C, ajustes=NITIDA, edicion=_reemplazar_foto),
    ),
    (
        "F-27",
        "Rol de pagos editado, impreso y escaneado (edición lavada)",
        "ROL_DE_PAGOS",
        [RECHAZADO, REVISION],
        "Rechazado o revisión (limitación conocida)",
        True,
        Plan(R, modo="escaneo", formato="pdf", edicion=_sueldo_editado, lavado=True),
    ),
    (
        "F-28",
        "Rol de pagos subido como cédula",
        "CEDULA",
        [RECHAZADO],
        "Rechazado",
        False,
        Plan(R, modo="escaneo"),
    ),
    (
        "F-29",
        "Cédula de otra persona (no coincide con el expediente)",
        "CEDULA",
        [RECHAZADO],
        "Rechazado",
        False,
        Plan(C, ajustes=NITIDA, declarado=_otra_persona),
    ),
]
BLANCO = ("F-30", "Imagen en blanco", "CEDULA", [REVISION], "Revisión humana", False)


def generar(salida: Path, semilla: int = SEMILLA, referencia: date | None = None) -> list[Caso]:
    ref = referencia or date.today()
    salida.mkdir(parents=True, exist_ok=True)
    casos: list[Caso] = []
    for i, (cid, desc, tipo, esperado, texto, limitacion, plan) in enumerate(CASOS):
        rng = random.Random(semilla * 100 + i)
        contenido, ext, declarado = _documento(plan, rng, ref)
        nombre = f"{cid}.{ext}"
        (salida / nombre).write_bytes(contenido)
        casos.append(
            Caso(
                cid,
                desc,
                tipo,
                esperado,
                texto,
                limitacion,
                nombre,
                declarado.nombre,
                declarado.identificacion,
            )
        )
    cid, desc, tipo, esperado, texto, limitacion = BLANCO
    blanco = np.full((900, 1400, 3), 255, np.uint8)
    (salida / f"{cid}.jpg").write_bytes(archivos.jpeg(blanco, 90, None, None))
    casos.append(Caso(cid, desc, tipo, esperado, texto, limitacion, f"{cid}.jpg", "", ""))
    (salida / "casos.json").write_text(
        json.dumps(
            {
                "generador": "idp_ml.sintetico.funcionales",
                "semilla": semilla,
                "referencia": ref.isoformat(),
                "generado": datetime.now(UTC).isoformat(timespec="seconds"),
                "casos": [asdict(c) for c in casos],
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    return casos


def _documento(plan: Plan, rng: random.Random, ref: date) -> tuple[bytes, str, Declarado]:
    datos = generar_datos(plan.tipo, rng, ref)
    declarado = declarado_legitimo(datos, rng)
    if plan.declarado is not None:
        declarado = plan.declarado(datos, rng, ref)
    if plan.datos is not None:
        datos = plan.datos(datos, rng, ref)
    doc = renderizar(datos, rng)
    edicion = plan.edicion(doc, rng) if plan.edicion is not None else None
    captura: Captura = degradaciones.muestrear(
        rng, doc.lienzo.ancho, doc.lienzo.alto, plan.modo, plan.ilegible
    )
    if plan.ajustes:
        cambios: dict[str, Any] = {k: (int(v) if k == "calidad_jpeg" else v) for k, v in plan.ajustes.items()}
        captura = replace(captura, **cambios)
    limpia = cv2.cvtColor(np.asarray(doc.lienzo.imagen), cv2.COLOR_RGB2BGR)
    if edicion is not None and plan.lavado:
        limpia = edicion.aplicar_limpia(limpia)
    imagen = degradaciones.capturar(limpia, captura)
    if edicion is not None and not plan.lavado:
        imagen = edicion.aplicar_captura(imagen, captura, False)
    if plan.post is not None:
        imagen = plan.post(imagen)
    creado = datetime.combine(ref - timedelta(days=rng.randint(0, 10)), time(rng.randint(8, 18)), UTC)
    if plan.formato == "pdf":
        productor = "HP Scan" if plan.modo == "escaneo" else "Microsoft® Word 2021"
        return archivos.pdf(imagen, productor, creado, 88), "pdf", declarado
    if plan.formato == "png":
        return archivos.png(imagen), "png", declarado
    camara = archivos.CAMARAS[0] if plan.modo == "foto" else None
    return archivos.jpeg(imagen, 92, None, camara), "jpg", declarado
