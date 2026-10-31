"""Métricas del capítulo de resultados: decisión, detección de fraude, extracción y OCR."""

from __future__ import annotations

from collections import Counter, defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

import numpy as np
from idp.domain.reglas.texto import normalizar
from rapidfuzz.distance import Levenshtein

DECISIONES = ("APROBADO", "REVISION_HUMANA", "RECHAZADO")
ETIQUETAS = ("VALIDO", "FRAUDE", "ILEGIBLE")


@dataclass(frozen=True)
class Resultado:
    archivo: str
    tipo: str
    etiqueta: str
    tecnica: str
    decision: str
    campos_esperados: dict[str, str]
    campos_extraidos: dict[str, str | None]
    hallazgos: tuple[str, ...]
    segundos: float
    alterado: str = ""
    """`campo:clase` del valor que alucinó el extractor de referencia, o vacío."""


def matriz_decision(resultados: Iterable[Resultado]) -> dict[str, dict[str, int]]:
    conteo = Counter((r.etiqueta, r.decision) for r in resultados)
    return {e: {d: conteo[(e, d)] for d in DECISIONES} for e in ETIQUETAS}


def resumen_decision(resultados: Sequence[Resultado]) -> dict[str, float]:
    """Tasas por etiqueta. «Detección» es que un fraude no se apruebe sin revisión humana. Los documentos con
    una alucinación simulada quedan fuera: se miden aparte, en `deteccion_alucinaciones`."""

    def tasa(etiqueta: str, decisiones: set[str]) -> float:
        grupo = [r for r in resultados if r.etiqueta == etiqueta and not r.alterado]
        return sum(r.decision in decisiones for r in grupo) / len(grupo) if grupo else float("nan")

    return {
        "fraude_detectado": tasa("FRAUDE", {"REVISION_HUMANA", "RECHAZADO"}),
        "fraude_rechazado": tasa("FRAUDE", {"RECHAZADO"}),
        "valido_aprobado": tasa("VALIDO", {"APROBADO"}),
        "valido_a_revision": tasa("VALIDO", {"REVISION_HUMANA"}),
        "valido_rechazado": tasa("VALIDO", {"RECHAZADO"}),
        "ilegible_no_aprobado": tasa("ILEGIBLE", {"REVISION_HUMANA", "RECHAZADO"}),
    }


def deteccion_por_tecnica(resultados: Iterable[Resultado]) -> dict[str, dict[str, float]]:
    grupos: dict[str, list[Resultado]] = defaultdict(list)
    for r in resultados:
        if r.etiqueta == "FRAUDE":
            grupos[r.tecnica or "desconocida"].append(r)
    return {
        tecnica: {
            "n": len(grupo),
            "detectado": sum(r.decision != "APROBADO" for r in grupo) / len(grupo),
            "rechazado": sum(r.decision == "RECHAZADO" for r in grupo) / len(grupo),
        }
        for tecnica, grupo in sorted(grupos.items())
    }


def deteccion_alucinaciones(resultados: Iterable[Resultado]) -> dict[str, dict[str, float]]:
    """Por clase de alteración: proporción con un hallazgo sobre el campo alterado y proporción no aprobada.

    Solo cuentan los documentos válidos: en un fraude, otro hallazgo podría tapar el efecto."""
    grupos: dict[str, list[Resultado]] = defaultdict(list)
    for r in resultados:
        if r.alterado and r.etiqueta == "VALIDO":
            clase = r.alterado.split(":")[1]
            grupos[clase].append(r)
            grupos["todas"].append(r)

    def senalado(r: Resultado) -> bool:
        campo = r.alterado.split(":")[0]
        return any(h.split(":")[1] == campo for h in r.hallazgos)

    return {
        clase: {
            "n": len(g),
            "senalada": sum(senalado(r) for r in g) / len(g),
            "no_aprobada": sum(r.decision != "APROBADO" for r in g) / len(g),
        }
        for clase, g in sorted(grupos.items())
    }


def iguales(esperado: str, extraido: str | None) -> bool:
    """Coincidencia tras normalizar mayúsculas, tildes, signos y espacios."""
    return normalizar(esperado) == normalizar(extraido or "")


def exactitud_campos(resultados: Iterable[Resultado]) -> dict[str, float]:
    """Exactitud por campo sobre documentos legibles con valor esperado."""
    aciertos: Counter[str] = Counter()
    totales: Counter[str] = Counter()
    for r in resultados:
        if r.etiqueta == "ILEGIBLE":
            continue
        for campo, esperado in r.campos_esperados.items():
            if not esperado:
                continue
            clave = f"{r.tipo}.{campo}"
            totales[clave] += 1
            aciertos[clave] += iguales(esperado, r.campos_extraidos.get(campo))
    return {clave: aciertos[clave] / totales[clave] for clave in sorted(totales)}


def latencias(resultados: Sequence[Resultado]) -> dict[str, float]:
    segundos = np.array([r.segundos for r in resultados]) if resultados else np.zeros(1)
    return {
        "latencia_p50_s": float(np.percentile(segundos, 50)),
        "latencia_p95_s": float(np.percentile(segundos, 95)),
    }


def cer(referencia: str, hipotesis: str) -> float:
    """Tasa de error de caracteres con espacios normalizados (distancia de Levenshtein / largo)."""
    ref, hip = " ".join(referencia.split()), " ".join(hipotesis.split())
    return Levenshtein.distance(ref, hip) / max(len(ref), 1)


def wer(referencia: str, hipotesis: str) -> float:
    ref, hip = referencia.split(), hipotesis.split()
    return Levenshtein.distance(ref, hip) / max(len(ref), 1)
