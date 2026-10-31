"""Política versionada de validación: umbrales de reglas y de decisión.

Cada resultado registra la versión de política en `modelVersion`, de modo que una decisión on-chain
siempre se puede reproducir con los mismos umbrales.

- v1: reglas de completitud, formato, vigencia, coherencia y anclaje OCR.
- v2: v1 más el análisis forense del archivo (ADR 0022). Cada indicio con puntuación ≥ `umbral_forense`
  es una advertencia, así que el documento va a revisión humana y nunca se rechaza solo por el forense.
- v3: v2 más los modelos de texto sobre el OCR (ADR 0023): el clasificador avisa si el texto parece de
  otro tipo de documento, y el NER verificador avisa si lee otro valor para un campo. También son
  advertencias.
"""

from __future__ import annotations

from dataclasses import dataclass

from idp.domain.modelos import Decision, DocumentoExtraido, Hallazgo, Severidad


@dataclass(frozen=True)
class PoliticaValidacion:
    version: int = 1
    umbral_aprobacion: float = 0.85
    """Score mínimo para aprobar sin revisión humana."""
    umbral_confianza_campo: float = 0.60
    """Por debajo, un campo se marca para revisión."""
    umbral_error_certero: float = 0.80
    """Un formato inválido solo es ERROR si el extractor estaba seguro; si no, puede ser mala lectura."""
    similitud_nombre_ok: float = 0.90
    similitud_nombre_minima: float = 0.75
    anclaje_ocr_minimo: float = 0.80
    edad_minima: int = 18
    dias_vigencia_planilla: int = 90
    dias_vigencia_certificado: int = 90
    meses_vigencia_rol: int = 3
    penalizacion_advertencia: float = 0.90
    tope_score_con_error: float = 0.30
    umbral_forense: float = 0.50
    """Puntuación calibrada (0,5 = umbral de la técnica) desde la que un indicio forense se reporta."""
    umbral_tipo: float = 0.80
    """Confianza del clasificador desde la que un tipo distinto del declarado se reporta."""
    umbral_entidad: float = 0.60
    """Confianza mínima de una entidad del NER para contrastarla con el valor extraído."""

    @property
    def incluye_forense(self) -> bool:
        return self.version >= 2

    @property
    def incluye_modelos_texto(self) -> bool:
        return self.version >= 3

    def decidir(self, documento: DocumentoExtraido, hallazgos: list[Hallazgo]) -> tuple[Decision, float]:
        """Score = confianza media × penalización por advertencia; cualquier ERROR rechaza."""
        errores = sum(1 for h in hallazgos if h.severidad is Severidad.ERROR)
        advertencias = sum(1 for h in hallazgos if h.severidad is Severidad.ADVERTENCIA)

        score = documento.confianza_media() * self.penalizacion_advertencia**advertencias
        if errores:
            return Decision.RECHAZADO, round(min(score, self.tope_score_con_error), 4)
        score = round(min(max(score, 0.0), 1.0), 4)
        if advertencias or score < self.umbral_aprobacion:
            return Decision.REVISION_HUMANA, score
        return Decision.APROBADO, score


POLITICA_V2 = PoliticaValidacion(version=2)
POLITICA_V3 = PoliticaValidacion(version=3)
