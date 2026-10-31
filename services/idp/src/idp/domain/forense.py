"""Resultado del análisis forense de un archivo: indicios de manipulación por técnica."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class IndicioForense:
    tecnica: str
    """`ela` o `metadatos`."""
    puntuacion: float
    """0 a 1; 0,5 es el umbral calibrado de la técnica."""
    detalle: str

    def __post_init__(self) -> None:
        if not 0.0 <= self.puntuacion <= 1.0:
            raise ValueError("puntuacion fuera de [0, 1]")


@dataclass(frozen=True)
class AnalisisForense:
    indicios: tuple[IndicioForense, ...] = ()

    def puntuacion(self, tecnica: str) -> float:
        return max((i.puntuacion for i in self.indicios if i.tecnica == tecnica), default=0.0)

    def maxima(self) -> float:
        return max((i.puntuacion for i in self.indicios), default=0.0)
