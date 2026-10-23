"""Punto de entrada: `uvicorn idp.api.main:crear_app_desde_entorno --factory`."""

from __future__ import annotations

from fastapi import FastAPI

from idp.api.app import crear_app
from idp.config import Configuracion
from idp.contenedor import construir_caso_uso


def crear_app_desde_entorno() -> FastAPI:
    cfg = Configuracion()  # los campos obligatorios llegan por entorno
    return crear_app(
        caso_uso=construir_caso_uso(cfg),
        token_servicio=cfg.token_servicio.get_secret_value(),
        max_bytes=cfg.max_bytes,
    )
