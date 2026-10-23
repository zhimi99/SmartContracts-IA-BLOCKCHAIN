"""Normalización y comparación de texto para coherencia de nombres y anclaje en el OCR."""

from __future__ import annotations

import re
import unicodedata
from difflib import SequenceMatcher


def normalizar(texto: str) -> str:
    """Mayúsculas, sin tildes ni signos, espacios simples."""
    sin_tildes = unicodedata.normalize("NFKD", texto).encode("ascii", "ignore").decode("ascii")
    return " ".join(re.sub(r"[^A-Z0-9]+", " ", sin_tildes.upper()).split())


def solo_digitos(texto: str) -> str:
    return re.sub(r"\D", "", texto)


def similitud_nombres(a: str, b: str) -> float:
    """Similitud 0-1 independiente del orden (apellidos-nombres frente a nombres-apellidos)."""
    tokens_a = sorted(normalizar(a).split())
    tokens_b = sorted(normalizar(b).split())
    if not tokens_a or not tokens_b:
        return 0.0
    return SequenceMatcher(None, " ".join(tokens_a), " ".join(tokens_b)).ratio()


def proporcion_tokens_presentes(valor: str, texto: str) -> float:
    tokens = normalizar(valor).split()
    if not tokens:
        return 0.0
    disponibles = set(normalizar(texto).split())
    return sum(1 for t in tokens if t in disponibles) / len(tokens)
