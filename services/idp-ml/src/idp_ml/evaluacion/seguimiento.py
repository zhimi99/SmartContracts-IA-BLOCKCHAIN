"""Registro de experimentos en MLflow: parámetros, métricas y artefactos de cada corrida.

Por defecto usa una base SQLite local (`sqlite:///mlflow.db`, ignorada por git). Para verla:
`uvx mlflow ui --backend-store-uri sqlite:///mlflow.db`. Con `MLFLOW_TRACKING_URI` se apunta a un
servidor compartido.
"""

from __future__ import annotations

import json
import os
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Protocol

URI_POR_DEFECTO = "sqlite:///mlflow.db"


class Corrida(Protocol):
    def parametros(self, valores: Mapping[str, Any]) -> None: ...

    def metricas(self, valores: Mapping[str, float]) -> None: ...

    def json(self, contenido: Any, nombre: str) -> None: ...

    def texto(self, contenido: str, nombre: str) -> None: ...

    def archivo(self, ruta: Path) -> None: ...


class _CorridaMlflow:
    def __init__(self, mlflow: Any) -> None:
        self._mlflow = mlflow

    def parametros(self, valores: Mapping[str, Any]) -> None:
        self._mlflow.log_params({k: str(v)[:500] for k, v in valores.items()})

    def metricas(self, valores: Mapping[str, float]) -> None:
        self._mlflow.log_metrics({_clave(k): float(v) for k, v in valores.items() if v == v})  # sin NaN

    def json(self, contenido: Any, nombre: str) -> None:
        self._mlflow.log_dict(contenido, nombre)

    def texto(self, contenido: str, nombre: str) -> None:
        self._mlflow.log_text(contenido, nombre)

    def archivo(self, ruta: Path) -> None:
        self._mlflow.log_artifact(str(ruta))


class CorridaLocal:
    """Sin MLflow: escribe los mismos artefactos en una carpeta (útil en pruebas y sin servidor)."""

    def __init__(self, carpeta: Path) -> None:
        self.carpeta = carpeta
        carpeta.mkdir(parents=True, exist_ok=True)
        self.registro: dict[str, dict[str, Any]] = {"parametros": {}, "metricas": {}}

    def parametros(self, valores: Mapping[str, Any]) -> None:
        self.registro["parametros"].update(valores)
        self._guardar()

    def metricas(self, valores: Mapping[str, float]) -> None:
        self.registro["metricas"].update(valores)
        self._guardar()

    def json(self, contenido: Any, nombre: str) -> None:
        (self.carpeta / nombre).write_text(
            json.dumps(contenido, ensure_ascii=False, indent=2, default=str), "utf-8"
        )

    def texto(self, contenido: str, nombre: str) -> None:
        (self.carpeta / nombre).write_text(contenido, "utf-8")

    def archivo(self, ruta: Path) -> None:
        (self.carpeta / ruta.name).write_bytes(ruta.read_bytes())

    def _guardar(self) -> None:
        self.json(self.registro, "corrida.json")


@contextmanager
def corrida(experimento: str, nombre: str, local: Path | None = None) -> Iterator[Corrida]:
    """Abre una corrida de MLflow, o una local si se pasa `local`."""
    if local is not None:
        yield CorridaLocal(local)
        return
    os.environ.setdefault("MLFLOW_DISABLE_AGENT_HINT", "1")
    import mlflow

    mlflow.set_tracking_uri(os.environ.get("MLFLOW_TRACKING_URI", URI_POR_DEFECTO))
    mlflow.set_experiment(experimento)
    with mlflow.start_run(run_name=nombre):
        yield _CorridaMlflow(mlflow)


def _clave(nombre: str) -> str:
    """MLflow solo admite letras, dígitos y `_-. /` en las claves de métricas."""
    return "".join(c if c.isalnum() or c in "_-. /" else "_" for c in nombre)
