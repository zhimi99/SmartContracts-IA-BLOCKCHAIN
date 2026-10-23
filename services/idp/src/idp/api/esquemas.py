"""DTO de la API interna del IDP. Los nombres siguen el esquema `Validacion` del contrato público."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from idp.domain.modelos import Decision, ResultadoFirmado, Severidad, TipoDocumento
from idp.infrastructure.firmante_eip712 import mensaje_eip712


class _Base(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class HallazgoDto(_Base):
    campo: str
    severidad: Severidad
    mensaje: str
    confianza: float | None = None


class MensajeFirmadoDto(_Base):
    """Mensaje EIP-712 `ResultadoValidacion` tal como se firmó: el oráculo lo verifica sin recalcular nada."""

    doc_hash: str = Field(pattern=r"^0x[a-f0-9]{64}$")
    tipo: int = Field(ge=1, le=255)
    score: int = Field(ge=0, le=10_000, description="Score en puntos básicos.")
    model_version: str = Field(pattern=r"^0x[a-f0-9]{64}$", description="modelVersion en UTF-8 como bytes32.")
    decision: int = Field(ge=1, le=255)
    emitido_en: int = Field(ge=0, description="Segundos Unix.")


class ValidacionDto(_Base):
    tipo: TipoDocumento
    decision: Decision
    score: float = Field(ge=0, le=1)
    hallazgos: list[HallazgoDto]
    campos_extraidos: dict[str, str | None]
    model_version: str
    doc_hash: str = Field(
        pattern=r"^0x[a-f0-9]{64}$",
        description="Huella firmada: SHA-256(sal ‖ SHA-256(archivo)) con la sal de la API (ADR 0018), o el "
        "SHA-256 del archivo si la petición no trae sal.",
    )
    emitido_en: datetime
    firma: str = Field(description="Firma EIP-712 del resultado (dominio GobernanzaIDP v1).")
    firmante: str
    mensaje_firmado: MensajeFirmadoDto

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
            mensaje_firmado=MensajeFirmadoDto.model_validate(_hex(mensaje_eip712(r))),
        )


def _hex(mensaje: dict[str, int | bytes]) -> dict[str, int | str]:
    return {campo: "0x" + v.hex() if isinstance(v, bytes) else v for campo, v in mensaje.items()}


class SaludDto(_Base):
    estado: str
    model_version: str
    firmante: str
