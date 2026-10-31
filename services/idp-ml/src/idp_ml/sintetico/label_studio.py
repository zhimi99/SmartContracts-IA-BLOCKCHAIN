"""Exportación a Label Studio: tareas con preanotaciones de cada campo para revisarlas o corregirlas.

Las cajas y transcripciones vienen del generador, así que la persona que etiqueta solo valida. Con
documentos reales el mismo proyecto sirve para anotar desde cero. Label Studio no muestra PDF como
imagen: las tareas cubren los archivos JPEG y PNG.

Uso: `label-studio start`, crear un proyecto con `config.xml` y conectar la carpeta del corpus como
almacenamiento local (`LABEL_STUDIO_LOCAL_FILES_DOCUMENT_ROOT`).
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import TYPE_CHECKING, Any
from xml.sax.saxutils import quoteattr

from idp.domain.campos import ESPECIFICACIONES

if TYPE_CHECKING:
    from idp_ml.sintetico.corpus import Muestra

MODELO = "generador-sintetico"


def configuracion() -> str:
    campos = sorted({spec.nombre for specs in ESPECIFICACIONES.values() for spec in specs})
    etiquetas = "\n".join(f"    <Label value={quoteattr(c)}/>" for c in campos)
    return f"""<View>
  <Image name="imagen" value="$image" zoomControl="true" rotateControl="true"/>
  <Choices name="etiqueta" toName="imagen" choice="single" showInline="true">
    <Choice value="VALIDO"/>
    <Choice value="FRAUDE"/>
    <Choice value="ILEGIBLE"/>
  </Choices>
  <RectangleLabels name="campo" toName="imagen">
{etiquetas}
  </RectangleLabels>
  <TextArea name="transcripcion" toName="imagen" editable="true" perRegion="true" required="false"
            placeholder="Valor impreso" displayMode="region-list"/>
</View>
"""


def tarea(muestra: Muestra) -> dict[str, object]:
    anotacion = muestra.anotacion
    ancho, alto = anotacion["ancho"], anotacion["alto"]
    regiones: dict[str, list[dict[str, Any]]] = {}
    for palabra in anotacion["palabras"]:
        if palabra["campo"]:
            regiones.setdefault(palabra["campo"], []).append(palabra)
    resultado: list[dict[str, object]] = []
    for indice, (campo, palabras) in enumerate(regiones.items()):
        x0 = min(p["caja"][0] for p in palabras)
        y0 = min(p["caja"][1] for p in palabras)
        x1 = max(p["caja"][2] for p in palabras)
        y1 = max(p["caja"][3] for p in palabras)
        geometria = {
            "x": 100 * x0 / ancho,
            "y": 100 * y0 / alto,
            "width": 100 * (x1 - x0) / ancho,
            "height": 100 * (y1 - y0) / alto,
            "rotation": 0,
        }
        comun = {"id": f"r{indice}", "to_name": "imagen", "original_width": ancho, "original_height": alto}
        resultado.append(
            {
                **comun,
                "from_name": "campo",
                "type": "rectanglelabels",
                "value": {**geometria, "rectanglelabels": [campo]},
            }
        )
        texto = " ".join(p["texto"] for p in palabras)
        resultado.append(
            {
                **comun,
                "from_name": "transcripcion",
                "type": "textarea",
                "value": {**geometria, "text": [texto]},
            }
        )
    resultado.append(
        {
            "id": "doc",
            "from_name": "etiqueta",
            "to_name": "imagen",
            "type": "choices",
            "value": {"choices": [muestra.etiqueta]},
        }
    )
    return {
        "data": {
            "image": f"/data/local-files/?d={muestra.archivo}",
            "tipo": muestra.tipo.value,
            "particion": muestra.particion,
        },
        "predictions": [{"model_version": MODELO, "score": 1.0, "result": resultado}],
    }


def escribir_label_studio(salida: Path, muestras: list[Muestra]) -> None:
    destino = salida / "label_studio"
    destino.mkdir(exist_ok=True)
    (destino / "config.xml").write_text(configuracion(), "utf-8")
    tareas = [tarea(m) for m in muestras if not m.archivo.endswith(".pdf")]
    (destino / "tareas.json").write_text(json.dumps(tareas, ensure_ascii=False), "utf-8")
