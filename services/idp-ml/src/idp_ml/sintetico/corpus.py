"""Generación reproducible del corpus sintético con el formato de `dataset/LEEME.md`.

Salida:

```
<salida>/
  cedula/0001.jpg ...           una carpeta por tipo
  cedula.csv ...                etiquetas por tipo (columnas del LEEME + `particion` y `tecnica`)
  anotaciones.jsonl             palabras con caja y campo, texto impreso y detalles de la captura
  label_studio/                 tareas con preanotaciones y la configuración de etiquetado
  manifiesto.json               parámetros, conteos y huellas de las fuentes
```

La misma semilla y las mismas fuentes producen los mismos documentos y etiquetas.
"""

from __future__ import annotations

import csv
import hashlib
import json
import random
from collections import Counter
from collections.abc import Iterator
from dataclasses import asdict, dataclass, field
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from idp.domain.campos import especificaciones
from idp.domain.modelos import TipoDocumento

from idp_ml.sintetico import archivos, degradaciones
from idp_ml.sintetico.alteraciones import (
    Declarado,
    Edicion,
    declarado_legitimo,
    fraude_semantico,
    fraude_visual,
    suplantacion,
)
from idp_ml.sintetico.degradaciones import Captura, ImagenBgr, Modo
from idp_ml.sintetico.identidades import generar_persona
from idp_ml.sintetico.lienzo import FAMILIAS, Palabra, repartir, ruta_fuente, texto_y_entidades
from idp_ml.sintetico.plantillas import DocumentoRenderizado, generar_datos, renderizar

VERSION_GENERADOR = "1.1.0"
ETIQUETAS = ("VALIDO", "FRAUDE", "ILEGIBLE")
PARTICIONES = ("entrenamiento", "validacion", "prueba")

_FORMATOS: dict[TipoDocumento, tuple[tuple[str, float], ...]] = {
    TipoDocumento.CEDULA: (("jpg", 0.85), ("png", 0.15)),
    TipoDocumento.CONTRATO_ARRIENDO: (("pdf", 0.5), ("jpg", 0.4), ("png", 0.1)),
    TipoDocumento.ROL_DE_PAGOS: (("pdf", 0.4), ("jpg", 0.45), ("png", 0.15)),
    TipoDocumento.CERTIFICADO_PROPIEDAD: (("pdf", 0.5), ("jpg", 0.4), ("png", 0.1)),
    TipoDocumento.PLANILLA_SERVICIOS: (("pdf", 0.4), ("jpg", 0.5), ("png", 0.1)),
}
_MODOS: dict[TipoDocumento, tuple[tuple[Modo, float], ...]] = {
    TipoDocumento.CEDULA: (("foto", 0.65), ("escaneo", 0.35)),
}
_MODOS_DEFECTO: tuple[tuple[Modo, float], ...] = (("digital", 0.25), ("escaneo", 0.55), ("foto", 0.2))


@dataclass(frozen=True)
class ConfigCorpus:
    salida: Path
    por_tipo: int = 100
    semilla: int = 20261030
    referencia: date = date(2026, 11, 15)
    """Fecha «de hoy» del corpus: vigencias y antigüedades se calculan contra ella."""
    proporcion_fraude: float = 0.24
    proporcion_ilegible: float = 0.08
    proporcion_lavado: float = 0.15
    """Parte de los fraudes visuales editados antes de imprimir y escanear (casi sin huella de píxel)."""
    particion: tuple[float, float, float] = (0.6, 0.2, 0.2)
    tipos: tuple[TipoDocumento, ...] = tuple(TipoDocumento)


@dataclass
class Muestra:
    archivo: str
    tipo: TipoDocumento
    etiqueta: str
    motivo: str
    tecnica: str
    particion: str
    declarado: Declarado
    campos: dict[str, str]
    """Valores impresos normalizados; vacíos en el CSV si el documento es ilegible."""
    anotacion: dict[str, Any] = field(default_factory=dict)


def carpeta(tipo: TipoDocumento) -> str:
    return tipo.value.lower()


def generar(config: ConfigCorpus) -> list[Muestra]:
    config.salida.mkdir(parents=True, exist_ok=True)
    muestras = [m for tipo in config.tipos for m in _generar_tipo(config, tipo)]
    _escribir_csv(config, muestras)
    _escribir_anotaciones(config, muestras)
    from idp_ml.sintetico.label_studio import escribir_label_studio

    escribir_label_studio(config.salida, muestras)
    _escribir_manifiesto(config, muestras)
    return muestras


def _generar_tipo(config: ConfigCorpus, tipo: TipoDocumento) -> Iterator[Muestra]:
    # Semilla por tipo: agregar un tipo nuevo no cambia los documentos de los demás.
    rng = random.Random(f"{config.semilla}:{tipo.value}")
    n = config.por_tipo
    n_fraude, n_ilegible = round(n * config.proporcion_fraude), round(n * config.proporcion_ilegible)
    etiquetas = ["FRAUDE"] * n_fraude + ["ILEGIBLE"] * n_ilegible + ["VALIDO"] * (n - n_fraude - n_ilegible)
    rng.shuffle(etiquetas)
    particiones = _particiones(etiquetas, config.particion, rng)
    (config.salida / carpeta(tipo)).mkdir(exist_ok=True)
    for indice, (etiqueta, particion) in enumerate(zip(etiquetas, particiones, strict=True), start=1):
        yield _generar_documento(config, tipo, indice, etiqueta, particion, rng)


def _particiones(
    etiquetas: list[str], proporcion: tuple[float, float, float], rng: random.Random
) -> list[str]:
    """Partición estratificada por etiqueta, para que cada conjunto tenga fraudes e ilegibles."""
    resultado = [""] * len(etiquetas)
    for etiqueta in ETIQUETAS:
        indices = [i for i, e in enumerate(etiquetas) if e == etiqueta]
        rng.shuffle(indices)
        corte1 = round(len(indices) * proporcion[0])
        corte2 = corte1 + round(len(indices) * proporcion[1])
        for posicion, i in enumerate(indices):
            resultado[i] = PARTICIONES[0 if posicion < corte1 else 1 if posicion < corte2 else 2]
    return resultado


def _generar_documento(
    config: ConfigCorpus, tipo: TipoDocumento, indice: int, etiqueta: str, particion: str, rng: random.Random
) -> Muestra:
    ref = config.referencia
    datos = generar_datos(tipo, rng, ref)
    declarado = declarado_legitimo(datos, rng)
    motivo, tecnica = "", "ninguna"
    edicion: Edicion | None = None
    lavado = cuidadosa = False

    if etiqueta == "FRAUDE":
        clase = _elegir(rng, (("visual", 0.55), ("semantico", 0.3), ("suplantacion", 0.15)))
        if clase == "suplantacion" and (s := suplantacion(datos, generar_persona(rng, ref))):
            declarado, motivo = s
            tecnica = "suplantacion"
        elif clase == "semantico" and (f := fraude_semantico(datos, rng, ref)):
            datos, motivo = f
            tecnica = "semantico"
        else:
            clase = "visual"
    doc = renderizar(datos, rng)
    if etiqueta == "FRAUDE" and tecnica == "ninguna":
        edicion = fraude_visual(doc, rng, ref)
        motivo = edicion.descripcion
        lavado = rng.random() < config.proporcion_lavado
        cuidadosa = rng.random() < 0.3
        tecnica = type(edicion).__name__ + ("+lavado" if lavado else "")

    modo = _elegir(rng, _MODOS.get(tipo, _MODOS_DEFECTO))
    captura = degradaciones.muestrear(rng, doc.lienzo.ancho, doc.lienzo.alto, modo, etiqueta == "ILEGIBLE")
    limpia = cv2.cvtColor(np.asarray(doc.lienzo.imagen), cv2.COLOR_RGB2BGR)
    if edicion is not None and lavado:
        limpia = edicion.aplicar_limpia(limpia)
    imagen = degradaciones.capturar(limpia, captura)
    if edicion is not None and not lavado:
        imagen = edicion.aplicar_captura(imagen, captura, cuidadosa)
    elif etiqueta != "FRAUDE" and rng.random() < 0.4:
        imagen = degradaciones.jpeg(imagen, rng.randint(70, 90))  # reenviado por mensajería
    if etiqueta == "ILEGIBLE":
        motivo = "Captura borrosa, con poco contraste y muy comprimida"

    formato = _elegir(rng, _FORMATOS[tipo])
    editado = edicion is not None and not lavado
    contenido, metadatos = _codificar(imagen, formato, captura, editado, rng, ref)
    nombre = f"{carpeta(tipo)}/{indice:04d}.{formato}"
    (config.salida / nombre).write_bytes(contenido)

    impresos = {**datos.campos, **(edicion.campos if edicion else {})}
    campos = {spec.nombre: impresos.get(spec.nombre, "") for spec in especificaciones(tipo)}
    if etiqueta == "ILEGIBLE":
        motivo = motivo or "Ilegible"
    return Muestra(
        archivo=nombre,
        tipo=tipo,
        etiqueta=etiqueta,
        motivo=motivo,
        tecnica=tecnica,
        particion=particion,
        declarado=declarado,
        campos={k: "" for k in campos} if etiqueta == "ILEGIBLE" else campos,
        anotacion=_anotacion(doc, captura, nombre, impresos, campos, edicion, lavado, cuidadosa, metadatos),
    )


def _codificar(
    imagen: ImagenBgr, formato: str, captura: Captura, editado: bool, rng: random.Random, ref: date
) -> tuple[bytes, dict[str, str]]:
    creado = datetime.combine(ref - timedelta(days=rng.randint(0, 30)), time(rng.randint(8, 18)), UTC)
    metadatos: dict[str, str] = {}
    if formato == "png":
        return archivos.png(imagen), metadatos
    if formato == "jpg":
        software = rng.choice(archivos.EDITORES_IMAGEN) if editado and rng.random() < 0.4 else None
        camara = rng.choice(archivos.CAMARAS) if captura.modo == "foto" else None
        if software:
            metadatos["software"] = software
        return archivos.jpeg(imagen, rng.randint(82, 95), software, camara), metadatos
    productor = rng.choice(archivos.PRODUCTORES_LEGITIMOS)
    contenido = archivos.pdf(imagen, productor, creado, rng.randint(75, 92))
    if editado and rng.random() < 0.5:
        editor = rng.choice(archivos.EDITORES_PDF)
        contenido = archivos.actualizacion_incremental(
            contenido, editor, creado + timedelta(days=rng.randint(1, 20))
        )
        metadatos["productor"] = editor
    return contenido, metadatos


def _anotacion(
    doc: DocumentoRenderizado,
    captura: Captura,
    nombre: str,
    impresos: dict[str, str],
    campos: dict[str, str],
    edicion: Edicion | None,
    lavado: bool,
    cuidadosa: bool,
    metadatos: dict[str, str],
) -> dict[str, Any]:
    """Palabras con su caja en la imagen final y su campo, con el texto que quedó tras la edición."""
    textos = edicion.textos if edicion else {}
    finales: list[tuple[Palabra, bool]] = []
    for p in doc.lienzo.palabras:
        if p.campo not in textos:
            finales.append((p, False))
        elif p == next(q for q in doc.lienzo.palabras if q.segmento == p.segmento):
            caja = doc.lienzo.segmentos[p.segmento].caja
            finales += [
                (Palabra(t, c, p.campo, p.segmento), True) for t, c in repartir(textos[p.campo], caja)
            ]
    palabras = [
        {
            "texto": p.texto,
            "caja": list(asdict(degradaciones.proyectar_caja(p.caja, captura)).values()),
            "campo": p.campo if p.campo and not p.campo.startswith("_") else None,
            "editado": editado,
        }
        for p, editado in finales
    ]
    ancho, alto = captura.tamano
    texto, entidades = texto_y_entidades([p for p, _ in finales])
    return {
        "archivo": nombre,
        "tipo": doc.datos.tipo.value,
        "ancho": ancho,
        "alto": alto,
        "captura": captura.modo,
        "calidadJpeg": captura.calidad_jpeg,
        "edicion": {"tipo": type(edicion).__name__, "lavado": lavado, "cuidadosa": cuidadosa}
        if edicion
        else None,
        "metadatos": metadatos,
        "camposImpresos": {k: v for k, v in impresos.items() if k in campos},
        "texto": texto,
        "entidades": [list(t) for t in entidades],
        "palabras": palabras,
    }


def _escribir_csv(config: ConfigCorpus, muestras: list[Muestra]) -> None:
    for tipo in config.tipos:
        filas = [m for m in muestras if m.tipo is tipo]
        nombres = [spec.nombre for spec in especificaciones(tipo)]
        columnas = ["archivo", "etiqueta", "motivo", "nombreDeclarado", "identificacionDeclarada", *nombres]
        with (config.salida / f"{carpeta(tipo)}.csv").open("w", newline="", encoding="utf-8") as archivo:
            escritor = csv.writer(archivo)
            escritor.writerow([*columnas, "particion", "tecnica"])
            for m in filas:
                escritor.writerow(
                    [
                        m.archivo,
                        m.etiqueta,
                        m.motivo,
                        m.declarado.nombre,
                        m.declarado.identificacion,
                        *(m.campos[n] for n in nombres),
                        m.particion,
                        m.tecnica,
                    ]
                )


def _escribir_anotaciones(config: ConfigCorpus, muestras: list[Muestra]) -> None:
    with (config.salida / "anotaciones.jsonl").open("w", encoding="utf-8") as archivo:
        for m in muestras:
            archivo.write(
                json.dumps(
                    {**m.anotacion, "etiqueta": m.etiqueta, "particion": m.particion}, ensure_ascii=False
                )
            )
            archivo.write("\n")


def _escribir_manifiesto(config: ConfigCorpus, muestras: list[Muestra]) -> None:
    fuentes = {}
    for familia in FAMILIAS:
        ruta = ruta_fuente(familia)
        fuentes[familia] = (
            {"archivo": Path(ruta).name, "sha256": hashlib.sha256(Path(ruta).read_bytes()).hexdigest()}
            if ruta
            else None
        )
    conteo = Counter((m.tipo.value, m.etiqueta, m.particion) for m in muestras)
    manifiesto = {
        "generador": VERSION_GENERADOR,
        "creado": datetime.now(UTC).isoformat(timespec="seconds"),
        "semilla": config.semilla,
        "referencia": config.referencia.isoformat(),
        "porTipo": config.por_tipo,
        "proporciones": {
            "fraude": config.proporcion_fraude,
            "ilegible": config.proporcion_ilegible,
            "lavado": config.proporcion_lavado,
            "particion": list(config.particion),
        },
        "total": len(muestras),
        "conteo": [
            {"tipo": t, "etiqueta": e, "particion": p, "n": n} for (t, e, p), n in sorted(conteo.items())
        ],
        "tecnicas": dict(Counter(m.tecnica for m in muestras)),
        "fuentes": fuentes,
        "licencia": "CC BY 4.0. Datos ficticios: ningún nombre ni cédula pertenece a una persona real.",
    }
    (config.salida / "manifiesto.json").write_text(
        json.dumps(manifiesto, ensure_ascii=False, indent=2), "utf-8"
    )


def _elegir(rng: random.Random, opciones: tuple[tuple[Any, float], ...]) -> Any:
    valores, pesos = zip(*opciones, strict=True)
    return rng.choices(valores, weights=pesos)[0]
