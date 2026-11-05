"""Configuración por variables de entorno con prefijo `IDP_` (ver `.env.example` en la raíz)."""

from __future__ import annotations

from pathlib import Path
from typing import Literal

from pydantic import SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Configuracion(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="IDP_", env_file=".env", extra="ignore")

    extractor: Literal["claude", "local", "respaldo", "consenso"] = "respaldo"
    """claude | local | respaldo (local y, si falla o duda, Claude) | consenso (ambos en paralelo)."""
    umbral_respaldo: float = 0.70

    claude_modelo: str = "claude-opus-5-5"
    claude_esfuerzo: Literal["low", "medium", "high", "xhigh", "max"] = "medium"

    local_url: str = "http://localhost:11434"
    local_modelo: str = "qwen2.5vl:7b"
    local_timeout_s: float = 120.0

    ocr: Literal["ninguno", "paddle", "tesseract"] = "ninguno"

    forense: bool = False
    """Análisis forense del archivo (ELA y metadatos); activa la política v2."""

    modelos_texto: Path | None = None
    """Carpeta con `clasificador/` y `ner/` exportados a ONNX (ADR 0023). Activa la política v3, que además
    requiere `forense` y un OCR."""

    @field_validator("modelos_texto", mode="before")
    @classmethod
    def _vacio_es_ninguno(cls, valor: object) -> object:
        """`IDP_MODELOS_TEXTO=` vacío (como en `.env.example`) desactiva los modelos, no es `Path(".")`."""
        return None if isinstance(valor, str) and not valor.strip() else valor

    firmante_clave_privada: SecretStr
    chain_id: int = 1337

    token_servicio: SecretStr
    """Token que la API del módulo envía como `Authorization: Bearer`."""
    max_bytes: int = 10 * 1024 * 1024
