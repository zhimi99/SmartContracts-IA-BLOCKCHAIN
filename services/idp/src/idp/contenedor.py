"""Raíz de composición: conecta los adaptadores con el caso de uso según la configuración."""

from __future__ import annotations

import anthropic
import httpx

from idp.application.extractores_compuestos import ExtractorConRespaldo, ExtractorConsenso
from idp.application.validar_documento import ValidarDocumento
from idp.config import Configuracion
from idp.domain.politica import POLITICA_V2, POLITICA_V3, PoliticaValidacion
from idp.domain.puertos import ExtractorPort, OcrPort
from idp.infrastructure.extractores.claude import ExtractorClaude
from idp.infrastructure.extractores.local import ExtractorLocal
from idp.infrastructure.firmante_eip712 import FirmanteEip712, a_bytes32
from idp.infrastructure.forense.analizador import AnalizadorForense
from idp.infrastructure.preprocesamiento_opencv import PreprocesadorOpenCV


def construir_extractor(cfg: Configuracion) -> ExtractorPort:
    def claude() -> ExtractorPort:
        return ExtractorClaude(anthropic.Anthropic(), modelo=cfg.claude_modelo, esfuerzo=cfg.claude_esfuerzo)

    def local() -> ExtractorPort:
        cliente = httpx.Client(base_url=cfg.local_url, timeout=cfg.local_timeout_s)
        return ExtractorLocal(cliente, modelo=cfg.local_modelo)

    match cfg.extractor:
        case "claude":
            return claude()
        case "local":
            return local()
        case "respaldo":
            return ExtractorConRespaldo(local(), claude(), umbral_confianza=cfg.umbral_respaldo)
        case "consenso":
            return ExtractorConsenso(claude(), local())


def construir_ocr(cfg: Configuracion) -> OcrPort | None:
    match cfg.ocr:
        case "paddle":
            from idp.infrastructure.ocr.paddle import OcrPaddle

            return OcrPaddle()
        case "tesseract":
            from idp.infrastructure.ocr.tesseract import OcrTesseract

            return OcrTesseract()
        case _:
            return None


def construir_caso_uso(cfg: Configuracion) -> ValidarDocumento:
    forense = AnalizadorForense() if cfg.forense else None
    ocr = construir_ocr(cfg)
    clasificador = reconocedor = None
    politica = POLITICA_V2 if forense else PoliticaValidacion()
    if cfg.modelos_texto is not None:
        if forense is None or ocr is None:
            raise ValueError("IDP_MODELOS_TEXTO requiere IDP_FORENSE=true y un IDP_OCR (política v3)")
        from idp.infrastructure.modelos_texto import ClasificadorTipoOnnx, ReconocedorEntidadesOnnx

        clasificador = ClasificadorTipoOnnx(cfg.modelos_texto / "clasificador")
        reconocedor = ReconocedorEntidadesOnnx(cfg.modelos_texto / "ner")
        politica = POLITICA_V3
    caso = ValidarDocumento(
        preprocesador=PreprocesadorOpenCV(),
        extractor=construir_extractor(cfg),
        firmante=FirmanteEip712(cfg.firmante_clave_privada.get_secret_value(), cfg.chain_id),
        ocr=ocr,
        politica=politica,
        forense=forense,
        clasificador=clasificador,
        reconocedor=reconocedor,
    )
    a_bytes32(caso.model_version)  # falla al arrancar, no en la primera validación
    return caso
