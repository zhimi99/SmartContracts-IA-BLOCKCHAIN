"""Lectura de un corpus con el formato de `dataset/LEEME.md` (sintético o real)."""

from __future__ import annotations

import csv
import json
from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from typing import Any

from idp.domain.campos import especificaciones
from idp.domain.modelos import DatosDeclarados, TipoDocumento

MEDIA_TYPES = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".pdf": "application/pdf",
}


@dataclass(frozen=True)
class Ejemplo:
    archivo: str
    ruta: Path
    tipo: TipoDocumento
    etiqueta: str
    motivo: str
    declarado: DatosDeclarados
    campos: dict[str, str]
    particion: str = ""
    tecnica: str = ""
    anotacion: dict[str, Any] = field(default_factory=dict, compare=False, repr=False)

    @property
    def media_type(self) -> str:
        return MEDIA_TYPES[self.ruta.suffix.lower()]


@dataclass(frozen=True)
class Corpus:
    raiz: Path
    ejemplos: tuple[Ejemplo, ...]
    referencia: date
    """Fecha «de hoy» con que se generó o recolectó el corpus."""

    def particion(self, nombre: str | None) -> list[Ejemplo]:
        return [e for e in self.ejemplos if nombre in (None, "todas") or e.particion == nombre]


def leer(raiz: Path) -> Corpus:
    manifiesto = raiz / "manifiesto.json"
    referencia = (
        date.fromisoformat(json.loads(manifiesto.read_text("utf-8"))["referencia"])
        if manifiesto.is_file()
        else date.today()
    )
    anotaciones = dict(_anotaciones(raiz / "anotaciones.jsonl"))
    ejemplos = []
    for tipo in TipoDocumento:
        archivo_csv = raiz / f"{tipo.value.lower()}.csv"
        if not archivo_csv.is_file():
            continue
        with archivo_csv.open(encoding="utf-8", newline="") as f:
            for fila in csv.DictReader(f):
                ejemplos.append(_ejemplo(raiz, tipo, fila, anotaciones.get(fila["archivo"], {})))
    return Corpus(raiz, tuple(ejemplos), referencia)


def _ejemplo(raiz: Path, tipo: TipoDocumento, fila: dict[str, str], anotacion: dict[str, Any]) -> Ejemplo:
    return Ejemplo(
        archivo=fila["archivo"],
        ruta=raiz / fila["archivo"],
        tipo=tipo,
        etiqueta=fila["etiqueta"].strip().upper(),
        motivo=fila.get("motivo", ""),
        declarado=DatosDeclarados(
            nombre_completo=fila.get("nombreDeclarado") or None,
            identificacion=fila.get("identificacionDeclarada") or None,
        ),
        campos={spec.nombre: (fila.get(spec.nombre) or "").strip() for spec in especificaciones(tipo)},
        particion=fila.get("particion", ""),
        tecnica=fila.get("tecnica", ""),
        anotacion=anotacion,
    )


def _anotaciones(ruta: Path) -> Iterator[tuple[str, dict[str, Any]]]:
    if not ruta.is_file():
        return
    with ruta.open(encoding="utf-8") as f:
        for linea in f:
            anotacion = json.loads(linea)
            yield anotacion["archivo"], anotacion
