import hashlib

import pytest
from eth_account import Account
from eth_account.messages import encode_typed_data
from fastapi.testclient import TestClient

from idp.api.app import crear_app
from idp.application.validar_documento import ValidarDocumento
from idp.domain.modelos import TipoDocumento
from idp.infrastructure.firmante_eip712 import TIPOS_EIP712, FirmanteEip712, dominio_eip712
from tests.apoyo import AHORA, CEDULA_VALIDA, ExtractorFake, PreprocesadorFake, documento

TOKEN = "token-de-prueba"
AUTH = {"Authorization": f"Bearer {TOKEN}"}


def _cliente(clave: str, extraido=None, max_bytes: int = 1024) -> TestClient:  # type: ignore[no-untyped-def]
    caso = ValidarDocumento(
        preprocesador=PreprocesadorFake(),
        extractor=ExtractorFake(extraido or documento(TipoDocumento.CEDULA), version="claude-opus-5-5"),
        firmante=FirmanteEip712(clave, 1337),
        reloj=lambda: AHORA,
    )
    return TestClient(crear_app(caso, token_servicio=TOKEN, max_bytes=max_bytes))


def _enviar(cliente: TestClient, contenido: bytes = b"imagen", **extra: str):  # type: ignore[no-untyped-def]
    return cliente.post(
        "/v1/validaciones",
        headers=extra.pop("headers", AUTH),  # type: ignore[arg-type]
        data={"tipo": "CEDULA", **extra},
        files={"archivo": ("cedula.png", contenido, "image/png")},
    )


def test_salud(clave_privada: str) -> None:
    cuerpo = _cliente(clave_privada).get("/salud").json()
    assert cuerpo["estado"] == "ok"
    assert cuerpo["modelVersion"] == "claude-opus-5-5/p1"
    assert cuerpo["firmante"].startswith("0x")


def test_validacion_devuelve_resultado_firmado_en_camel_case(clave_privada: str) -> None:
    respuesta = _enviar(
        _cliente(clave_privada),
        nombreDeclarado="María José Pérez López",
        identificacionDeclarada=CEDULA_VALIDA,
    )
    assert respuesta.status_code == 200
    cuerpo = respuesta.json()
    assert cuerpo["decision"] == "APROBADO"
    assert cuerpo["camposExtraidos"]["cedula"] == CEDULA_VALIDA
    assert cuerpo["docHash"].startswith("0x") and len(cuerpo["docHash"]) == 66
    assert cuerpo["firma"].startswith("0x") and len(cuerpo["firma"]) == 132
    assert cuerpo["hallazgos"] == []


def test_mensaje_firmado_se_verifica_tal_cual(clave_privada: str) -> None:
    """El oráculo recupera el firmante con el mensaje de la respuesta, sin recalcular score ni fechas."""
    cuerpo = _enviar(
        _cliente(clave_privada),
        nombreDeclarado="María José Pérez López",
        identificacionDeclarada=CEDULA_VALIDA,
    ).json()
    mensaje = cuerpo["mensajeFirmado"]
    assert mensaje["docHash"] == cuerpo["docHash"]
    assert mensaje["tipo"] == 1 and mensaje["decision"] == 1
    assert mensaje["score"] == round(cuerpo["score"] * 10_000)
    assert bytes.fromhex(mensaje["modelVersion"][2:]).rstrip(b"\0").decode() == cuerpo["modelVersion"]

    firmable = encode_typed_data(
        domain_data=dominio_eip712(1337),
        message_types=TIPOS_EIP712,
        message_data={k: bytes.fromhex(v[2:]) if isinstance(v, str) else v for k, v in mensaje.items()},
    )
    assert Account.recover_message(firmable, signature=cuerpo["firma"]) == cuerpo["firmante"]


def test_sal_cambia_la_huella_firmada(clave_privada: str) -> None:
    sal = "0x" + "ab" * 32
    cuerpo = _enviar(_cliente(clave_privada), b"imagen", sal=sal).json()
    esperado = hashlib.sha256(bytes.fromhex("ab" * 32) + hashlib.sha256(b"imagen").digest()).hexdigest()
    assert cuerpo["docHash"] == "0x" + esperado
    assert cuerpo["mensajeFirmado"]["docHash"] == cuerpo["docHash"]


def test_sal_mal_formada_se_rechaza(clave_privada: str) -> None:
    assert _enviar(_cliente(clave_privada), sal="0x1234").status_code == 422


def test_hallazgos_se_serializan_con_severidad(clave_privada: str) -> None:
    extraido = documento(TipoDocumento.CEDULA, fechaExpiracion="2020-01-01")
    cuerpo = _enviar(_cliente(clave_privada, extraido)).json()
    assert cuerpo["decision"] == "RECHAZADO"
    assert cuerpo["hallazgos"] == [
        {"campo": "fechaExpiracion", "severidad": "ERROR", "mensaje": "Cédula caducada", "confianza": None}
    ]


@pytest.mark.parametrize("cabeceras", [{}, {"Authorization": "Bearer otro"}, {"Authorization": "Basic x"}])
def test_requiere_token_de_servicio(clave_privada: str, cabeceras: dict[str, str]) -> None:
    respuesta = _enviar(_cliente(clave_privada), headers=cabeceras)  # type: ignore[arg-type]
    assert respuesta.status_code == 401
    assert respuesta.headers["content-type"] == "application/problem+json"


def test_rechaza_archivos_grandes_o_vacios(clave_privada: str) -> None:
    cliente = _cliente(clave_privada, max_bytes=10)
    assert _enviar(cliente, b"x" * 11).status_code == 413
    assert _enviar(cliente, b"").status_code == 422


def test_tipo_de_documento_invalido(clave_privada: str) -> None:
    respuesta = _cliente(clave_privada).post(
        "/v1/validaciones",
        headers=AUTH,
        data={"tipo": "PASAPORTE"},
        files={"archivo": ("x.png", b"x", "image/png")},
    )
    assert respuesta.status_code == 422


def test_fallo_del_extractor_responde_502_sin_filtrar_detalles(clave_privada: str) -> None:
    from idp.domain.errores import ExtraccionFallida

    respuesta = _enviar(_cliente(clave_privada, ExtraccionFallida("clave interna sk-123")))
    assert respuesta.status_code == 502
    assert "sk-123" not in respuesta.text
