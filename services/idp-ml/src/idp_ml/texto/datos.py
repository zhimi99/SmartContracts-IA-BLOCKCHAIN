"""Ejemplos de texto para el clasificador y el NER, con ruido de OCR para que generalicen al texto leído.

El generador guarda el texto impreso de cada documento y los tramos `(inicio, fin, campo)` de cada valor
(`anotaciones.jsonl`). El ruido cambia caracteres como lo hace un OCR (O↔0, I↔1, tildes perdidas,
letras omitidas, líneas unidas) y conserva la posición de cada tramo.
"""

from __future__ import annotations

import random
from dataclasses import dataclass

from idp.domain.campos import ESPECIFICACIONES
from idp.domain.modelos import TipoDocumento

from idp_ml.evaluacion.corpus import Corpus, Ejemplo

CAMPOS: tuple[str, ...] = tuple(sorted({s.nombre for specs in ESPECIFICACIONES.values() for s in specs}))
ETIQUETAS_NER: tuple[str, ...] = ("O", *(f"{p}-{c}" for c in CAMPOS for p in ("B", "I")))
TIPOS: tuple[str, ...] = tuple(t.value for t in TipoDocumento)

_PARECIDOS = {
    "O": "0",
    "0": "O",
    "I": "1",
    "1": "I",
    "l": "1",
    "S": "5",
    "5": "S",
    "B": "8",
    "8": "B",
    "Z": "2",
    "G": "6",
    "E": "F",
    "C": "G",
    ",": ".",
    ".": ",",
}
_SIN_TILDE = str.maketrans("ÁÉÍÓÚÑáéíóúñ", "AEIOUNaeioun")


@dataclass(frozen=True)
class TextoEtiquetado:
    archivo: str
    tipo: str
    particion: str
    texto: str
    entidades: tuple[tuple[int, int, str], ...]


def desde_corpus(corpus: Corpus, particion: str | None = None) -> list[TextoEtiquetado]:
    """Textos legibles con tramos (los ilegibles no tienen texto que el OCR pueda leer)."""
    return [_etiquetado(e) for e in corpus.particion(particion) if e.etiqueta != "ILEGIBLE" and _tiene(e)]


def _tiene(ejemplo: Ejemplo) -> bool:
    return bool(ejemplo.anotacion.get("texto")) and "entidades" in ejemplo.anotacion


def _etiquetado(ejemplo: Ejemplo) -> TextoEtiquetado:
    entidades = tuple((int(a), int(b), str(c)) for a, b, c in ejemplo.anotacion["entidades"])
    return TextoEtiquetado(
        ejemplo.archivo, ejemplo.tipo.value, ejemplo.particion, ejemplo.anotacion["texto"], entidades
    )


def con_ruido(ejemplo: TextoEtiquetado, rng: random.Random, intensidad: float) -> TextoEtiquetado:
    """Copia con ruido de OCR; `intensidad` es la probabilidad de alterar cada carácter."""
    sin_tildes = rng.random() < 0.3
    nuevo: list[str] = []
    posicion = [0] * (len(ejemplo.texto) + 1)
    for i, caracter in enumerate(ejemplo.texto):
        posicion[i] = len(nuevo)
        if sin_tildes:
            caracter = caracter.translate(_SIN_TILDE)
        if caracter == "\n" and rng.random() < 0.2:
            nuevo.append(" ")  # el OCR une dos líneas
            continue
        if caracter.isspace() or rng.random() >= intensidad:
            nuevo.append(caracter)
            continue
        azar = rng.random()
        if azar < 0.5 and caracter in _PARECIDOS:
            nuevo.append(_PARECIDOS[caracter])
        elif azar < 0.7:
            continue  # carácter omitido
        elif azar < 0.85:
            nuevo.append(caracter.lower() if caracter.isupper() else caracter.upper())
        else:
            nuevo.append(caracter)
            nuevo.append(caracter)
    posicion[len(ejemplo.texto)] = len(nuevo)
    texto = "".join(nuevo)
    entidades = tuple(
        (posicion[a], posicion[b], c) for a, b, c in ejemplo.entidades if posicion[b] > posicion[a]
    )
    return TextoEtiquetado(ejemplo.archivo, ejemplo.tipo, ejemplo.particion, texto, entidades)


def aumentar(
    ejemplos: list[TextoEtiquetado], copias: int, semilla: int, intensidad: tuple[float, float] = (0.0, 0.08)
) -> list[TextoEtiquetado]:
    """Los originales más `copias` versiones con ruido de cada uno."""
    rng = random.Random(semilla)
    resultado = list(ejemplos)
    for ejemplo in ejemplos:
        resultado += [con_ruido(ejemplo, rng, rng.uniform(*intensidad)) for _ in range(copias)]
    return resultado
