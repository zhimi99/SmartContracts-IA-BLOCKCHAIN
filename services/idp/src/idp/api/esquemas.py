"""DTO de la API interna del IDP. Los nombres siguen el esquema `Validacion` del contrato público."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from idp.domain.modelos import Decision, ResultadoFirmado, Severidad, TipoDocumento


class _Base(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class HallazgoDto(_Base):
    campo: str
    severidad: Severidad
    mensaje: str
    confianza: float | None = None


class ValidacionDto(_Base):
    tipo: TipoDocumento
    decision: Decision
    score: float = Field(ge=0, le=1)
    hallazgos: list[HallazgoDto]
    campos_extraidos: dict[str, str | None]
    model_version: str
    doc_hash: str = Field(pattern=r"^0x[a-f0-9]{64}$", description="SHA-256 del archivo original.")
    emitido_en: datetime
    firma: str = Field(description="Firma EIP-712 del resultado (dominio GobernanzaIDP v1).")
    firmante: str

    @classmethod
    def desde_dominio(cls, firmado: ResultadoFirmado) -> ValidacionDto:
        r = firmado.resultado
        return cls(
            tipo=r.tipo,
            decision=r.decision,
            score=r.score,
            hallazgos=[
                HallazgoDto(campo=h.campo, severidad=h.severidad, mensaje=h.mensaje, confianza=h.confianza)
                for h in r.hallazgos
            ],
            campos_extraidos=r.campos,
            model_version=r.model_version,
            doc_hash="0x" + r.doc_hash.hex(),
            emitido_en=r.emitido_en,
            firma=firmado.firma,
            firmante=firmado.firmante,
        )


class SaludDto(_Base):
    estado: str
    model_version: str
    firmante: str
