import hashlib

import pytest

from idp.application.validar_documento import SolicitudValidacion, ValidarDocumento
from idp.domain.modelos import DatosDeclarados, Decision, TipoDocumento
from idp.infrastructure.firmante_eip712 import FirmanteEip712, recuperar_firmante
from tests.apoyo import AHORA, CEDULA_VALIDA, ExtractorFake, OcrFake, PreprocesadorFake, documento

CHAIN_ID = 1337


def _caso(clave: str, doc_extraido, ocr=None) -> ValidarDocumento:  # type: ignore[no-untyped-def]
    return ValidarDocumento(
        preprocesador=PreprocesadorFake(),
        extractor=ExtractorFake(doc_extraido, version="claude-opus-5-5"),
        firmante=FirmanteEip712(clave, CHAIN_ID),
        ocr=ocr,
        reloj=lambda: AHORA,
    )


def test_flujo_completo_aprobado_y_firmado(clave_privada: str) -> None:
    caso = _caso(clave_privada, documento(TipoDocumento.CEDULA))
    contenido = b"%PDF-1.7 cedula sintetica"
    firmado = caso.ejecutar(
        SolicitudValidacion(
            tipo=TipoDocumento.CEDULA,
            contenido=contenido,
            media_type="image/png",
            declarado=DatosDeclarados("María José Pérez López", CEDULA_VALIDA),
        )
    )
    r = firmado.resultado
    assert r.decision is Decision.APROBADO
    assert r.doc_hash == hashlib.sha256(contenido).digest()
    assert r.model_version == "claude-opus-5-5/p1"
    assert r.emitido_en == AHORA
    assert r.campos["cedula"] == CEDULA_VALIDA
    assert recuperar_firmante(r, firmado.firma, CHAIN_ID) == firmado.firmante == caso.firmante


def test_con_sal_firma_la_huella_y_no_el_hash_del_archivo(clave_privada: str) -> None:
    """ADR 0018: on-chain va SHA-256(sal ‖ SHA-256(archivo)); sin la sal no se liga al archivo."""
    sal = bytes(range(32))
    contenido = b"cedula sintetica"
    firmado = _caso(clave_privada, documento(TipoDocumento.CEDULA)).ejecutar(
        SolicitudValidacion(TipoDocumento.CEDULA, contenido, "image/png", sal=sal)
    )
    esperado = hashlib.sha256(sal + hashlib.sha256(contenido).digest()).digest()
    assert firmado.resultado.doc_hash == esperado
    assert recuperar_firmante(firmado.resultado, firmado.firma, CHAIN_ID) == firmado.firmante


def test_sal_de_otro_largo_es_un_error() -> None:
    with pytest.raises(ValueError, match="32 bytes"):
        SolicitudValidacion(TipoDocumento.CEDULA, b"x", "image/png", sal=b"corta")


def test_texto_ocr_llega_al_extractor_y_a_las_reglas(clave_privada: str) -> None:
    extraido = documento(TipoDocumento.CEDULA, nombreCompleto="NOMBRE INVENTADO POR EL MODELO")
    caso = _caso(clave_privada, extraido, ocr=OcrFake("CEDULA 1710034065 PEREZ LOPEZ MARIA JOSE"))
    firmado = caso.ejecutar(SolicitudValidacion(TipoDocumento.CEDULA, b"x", "image/png"))
    assert firmado.resultado.decision is Decision.REVISION_HUMANA
    assert [h.campo for h in firmado.resultado.hallazgos] == ["nombreCompleto"]


def test_documento_de_otra_persona_se_rechaza(clave_privada: str) -> None:
    caso = _caso(clave_privada, documento(TipoDocumento.CEDULA))
    solicitud = SolicitudValidacion(
        TipoDocumento.CEDULA, b"x", "image/png", DatosDeclarados("Juan Mendoza", "0923456784")
    )
    resultado = caso.ejecutar(solicitud).resultado
    assert resultado.decision is Decision.RECHAZADO
    assert {h.campo for h in resultado.hallazgos} == {"cedula", "nombreCompleto"}


def test_firma_no_verifica_si_se_altera_el_resultado(clave_privada: str) -> None:
    from dataclasses import replace

    firmado = _caso(clave_privada, documento(TipoDocumento.CEDULA)).ejecutar(
        SolicitudValidacion(TipoDocumento.CEDULA, b"x", "image/png")
    )
    alterado = replace(firmado.resultado, decision=Decision.RECHAZADO)
    assert recuperar_firmante(alterado, firmado.firma, CHAIN_ID) != firmado.firmante
    assert recuperar_firmante(firmado.resultado, firmado.firma, chain_id=1) != firmado.firmante


def test_model_version_debe_caber_en_bytes32(clave_privada: str) -> None:
    caso = _caso(clave_privada, documento(TipoDocumento.CEDULA))
    caso._extractor = ExtractorFake(documento(TipoDocumento.CEDULA), version="x" * 40)
    with pytest.raises(ValueError, match="32 bytes"):
        caso.ejecutar(SolicitudValidacion(TipoDocumento.CEDULA, b"x", "image/png"))
