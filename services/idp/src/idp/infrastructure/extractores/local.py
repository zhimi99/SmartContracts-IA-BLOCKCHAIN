"""Extractor con un VLM local servido por Ollama (API nativa `/api/chat` con salida JSON por esquema).

Los datos personales no salen de la infraestructura del módulo. Modelos probados: `qwen2.5vl:7b`.
"""

from __future__ import annotations

import base64
from collections.abc import Sequence

import httpx
from pydantic import ValidationError

from idp.domain.errores import ExtraccionFallida
from idp.domain.modelos import DocumentoExtraido, ImagenDocumento, TipoDocumento
from idp.infrastructure.extractores.esquema import (
    INSTRUCCIONES_SISTEMA,
    a_dominio,
    instruccion_usuario,
    modelo_salida,
)


class ExtractorLocal:
    def __init__(self, cliente: httpx.Client, modelo: str = "qwen2.5vl:7b") -> None:
        self._cliente = cliente
        self._modelo = modelo

    @property
    def version(self) -> str:
        return self._modelo

    def extraer(
        self, tipo: TipoDocumento, paginas: Sequence[ImagenDocumento], texto_ocr: str | None
    ) -> DocumentoExtraido:
        modelo = modelo_salida(tipo)
        cuerpo = {
            "model": self._modelo,
            "stream": False,
            "format": modelo.model_json_schema(),
            "options": {"temperature": 0},
            "messages": [
                {"role": "system", "content": INSTRUCCIONES_SISTEMA},
                {
                    "role": "user",
                    "content": instruccion_usuario(tipo, texto_ocr),
                    "images": [base64.standard_b64encode(p.contenido).decode("ascii") for p in paginas],
                },
            ],
        }
        try:
            respuesta = self._cliente.post("/api/chat", json=cuerpo)
            respuesta.raise_for_status()
            salida = modelo.model_validate_json(respuesta.json()["message"]["content"])
        except (httpx.HTTPError, KeyError, ValueError, ValidationError) as error:
            raise ExtraccionFallida(f"Modelo local {self._modelo}: {error}") from error
        return a_dominio(tipo, salida, fuente=self._modelo)
