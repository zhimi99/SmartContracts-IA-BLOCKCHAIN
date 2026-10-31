"""Calibración y evaluación del análisis forense.

La calibración usa solo los documentos VÁLIDOS de las particiones de entrenamiento y validación (el
forense no se entrena): el umbral de cada técnica es el cuantil que deja una tasa de falsos positivos
objetivo. La evaluación se hace después en la partición de prueba, que la calibración nunca vio.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Sequence
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass

import numpy as np
from idp.infrastructure.forense.analizador import TECNICAS, AnalizadorForense, CalibracionForense
from idp.infrastructure.forense.comun import Calibracion

from idp_ml.evaluacion.corpus import Ejemplo


@dataclass(frozen=True)
class Medicion:
    archivo: str
    etiqueta: str
    tecnica_fraude: str
    estadisticos: dict[str, float]
    metadatos: float


def _medir(ejemplo: Ejemplo) -> Medicion:
    analizador = AnalizadorForense()
    contenido = ejemplo.ruta.read_bytes()
    estadisticos = analizador.estadisticos(contenido, ejemplo.media_type)
    metadatos = max((i.puntuacion for i in analizador.metadatos(contenido, ejemplo.media_type)), default=0.0)
    return Medicion(ejemplo.archivo, ejemplo.etiqueta, ejemplo.tecnica, estadisticos, metadatos)


def medir(ejemplos: Sequence[Ejemplo], procesos: int = 4) -> list[Medicion]:
    with ProcessPoolExecutor(procesos) as ejecutor:
        return list(ejecutor.map(_medir, ejemplos, chunksize=4))


def calibrar(mediciones: Sequence[Medicion], fpr_objetivo: float = 0.03) -> CalibracionForense:
    validos = [m for m in mediciones if m.etiqueta == "VALIDO"]
    if len(validos) < 20:
        raise ValueError("Se necesitan al menos 20 documentos válidos para calibrar")
    tecnicas = {}
    for tecnica in TECNICAS:
        valores = np.array([m.estadisticos.get(tecnica, 0.0) for m in validos])
        umbral = float(np.quantile(valores, 1 - fpr_objetivo))
        # La escala hace que la puntuación pase de ~0,27 a ~0,73 entre el percentil 90 y 2× el umbral.
        dispersion = max(umbral - float(np.quantile(valores, 0.9)), umbral * 0.05, 1e-3)
        tecnicas[tecnica] = Calibracion(round(umbral, 4), round(dispersion, 4))
    return CalibracionForense(tecnicas)


def evaluar(
    mediciones: Sequence[Medicion], calibracion: CalibracionForense, umbral: float = 0.5
) -> dict[str, dict[str, float]]:
    """Tasa de positivos por técnica y combinada, por grupo (válidos, ilegibles y cada tipo de fraude)."""

    def positivas(m: Medicion) -> dict[str, bool]:
        r = {t: calibracion.tecnicas[t].puntuar(m.estadisticos.get(t, 0.0)) >= umbral for t in TECNICAS}
        r["metadatos"] = m.metadatos >= umbral
        r["combinado"] = any(r.values())
        return r

    grupos: dict[str, list[dict[str, bool]]] = defaultdict(list)
    for m in mediciones:
        grupo = m.etiqueta if m.etiqueta != "FRAUDE" else f"FRAUDE:{m.tecnica_fraude}"
        grupos[grupo].append(positivas(m))
        if m.etiqueta == "FRAUDE" and m.tecnica_fraude.startswith(("Edicion", "Copia", "Foto")):
            grupos["FRAUDE:visual" + (":lavado" if "lavado" in m.tecnica_fraude else "")].append(positivas(m))
    return {
        grupo: {"n": len(filas), **{k: float(np.mean([f[k] for f in filas])) for k in filas[0]}}
        for grupo, filas in sorted(grupos.items())
    }


def a_dict(calibracion: CalibracionForense) -> dict[str, dict[str, float]]:
    return {t: {"umbral": c.umbral, "escala": c.escala} for t, c in calibracion.tecnicas.items()}
