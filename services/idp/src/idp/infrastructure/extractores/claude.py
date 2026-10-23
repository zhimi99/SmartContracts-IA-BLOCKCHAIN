"""Extractor con la API de Claude: visión + salida estructurada validada por Pydantic."""

from __future__ import annotations

import base64
import logging
from collections.abc import Sequence
from typing import Literal, cast, get_args

import anthropic
from anthropic.types.beta import BetaContentBlockParam, BetaImageBlockParam, BetaMessageParam

from idp.domain.errores import ExtraccionFallida
from idp.domain.modelos import DocumentoExtraido, ImagenDocumento, TipoDocumento
from idp.infrastructure.extractores.esquema import (
    INSTRUCCIONES_SISTEMA,
    a_dominio,
    instruccion_usuario,
    modelo_salida,
)

log = logging.getLogger(__name__)

Esfuerzo = Literal["low", "medium", "high", "xhigh", "max"]
MediaTypeImagen = Literal["image/jpeg", "image/png", "image/gif", "image/webp"]

# Si un clasificador de seguridad rechaza la solicitud, la API la reintenta en el modelo de respaldo
# recomendado sin otra llamada nuestra.
BETA_RESPALDO = "server-side-fallback-2026-07-01"


class ExtractorClaude:
    def __init__(
        self,
        cliente: anthropic.Anthropic,
        modelo: str = "claude-opus-5-5",
        esfuerzo: Esfuerzo = "medium",
        max_tokens: int = 16_000,
    ) -> None:
        self._cliente = cliente
        self._modelo = modelo
        self._esfuerzo = esfuerzo
        self._max_tokens = max_tokens

    @property
    def version(self) -> str:
        return self._modelo

    def extraer(
        self, tipo: TipoDocumento, paginas: Sequence[ImagenDocumento], texto_ocr: str | None
    ) -> DocumentoExtraido:
        contenido: list[BetaContentBlockParam] = [_bloque_imagen(p) for p in paginas]
        contenido.append({"type": "text", "text": instruccion_usuario(tipo, texto_ocr)})
        mensajes: list[BetaMessageParam] = [{"role": "user", "content": contenido}]
        try:
            respuesta = self._cliente.beta.messages.parse(
                model=self._modelo,
                max_tokens=self._max_tokens,
                betas=[BETA_RESPALDO],
                fallbacks="default",
                thinking={"type": "adaptive"},
                output_config={"effort": self._esfuerzo},
                system=INSTRUCCIONES_SISTEMA,
                messages=mensajes,
                output_format=modelo_salida(tipo),
            )
        except anthropic.APIError as error:
            raise ExtraccionFallida(f"Error de la API de Claude: {error}") from error

        if respuesta.stop_reason == "refusal":
            categoria = respuesta.stop_details.category if respuesta.stop_details else None
            raise ExtraccionFallida(f"Claude rechazó la solicitud (categoría {categoria})")
        if respuesta.stop_reason == "max_tokens":
            raise ExtraccionFallida("La respuesta superó max_tokens")
        if respuesta.parsed_output is None:
            raise ExtraccionFallida("La respuesta no contiene la salida estructurada")

        log.info("Extracción con %s (request %s)", respuesta.model, respuesta._request_id)
        return a_dominio(tipo, respuesta.parsed_output, fuente=respuesta.model)


def _bloque_imagen(pagina: ImagenDocumento) -> BetaImageBlockParam:
    if pagina.media_type not in get_args(MediaTypeImagen):
        raise ExtraccionFallida(f"Formato de imagen no admitido por la API: {pagina.media_type}")
    return {
        "type": "image",
        "source": {
            "type": "base64",
            "media_type": cast(MediaTypeImagen, pagina.media_type),
            "data": base64.standard_b64encode(pagina.contenido).decode("ascii"),
        },
    }
