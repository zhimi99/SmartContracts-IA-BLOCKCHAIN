import base64
import json
from types import SimpleNamespace
from typing import Any

import anthropic
import httpx
import pytest

from idp.domain.errores import ExtraccionFallida
from idp.domain.modelos import ImagenDocumento, TipoDocumento
from idp.infrastructure.extractores.claude import BETA_RESPALDO, ExtractorClaude
from idp.infrastructure.extractores.esquema import INSTRUCCIONES_SISTEMA, instruccion_usuario, modelo_salida
from idp.infrastructure.extractores.local import ExtractorLocal
from tests.apoyo import CAMPOS_VALIDOS, CEDULA_VALIDA

T = TipoDocumento.PLANILLA_SERVICIOS
PAGINAS = [ImagenDocumento(b"\x89PNG-1"), ImagenDocumento(b"\x89PNG-2")]


def _salida(confianza: float = 0.93, **cambios: str | None) -> dict[str, Any]:
    valores = {**CAMPOS_VALIDOS[T], **cambios}
    return {nombre: {"valor": valor, "confianza": confianza} for nombre, valor in valores.items()}


class _MensajesFake:
    def __init__(self, respuesta: Any) -> None:
        self.respuesta = respuesta
        self.kwargs: dict[str, Any] = {}

    def parse(self, **kwargs: Any) -> Any:
        self.kwargs = kwargs
        if isinstance(self.respuesta, Exception):
            raise self.respuesta
        return self.respuesta


def _cliente(respuesta: Any) -> tuple[Any, _MensajesFake]:
    mensajes = _MensajesFake(respuesta)
    return SimpleNamespace(beta=SimpleNamespace(messages=mensajes)), mensajes


def _respuesta(stop_reason: str = "end_turn", parsed: Any = None, **extra: Any) -> SimpleNamespace:
    return SimpleNamespace(
        stop_reason=stop_reason,
        parsed_output=parsed,
        model="claude-opus-5-5",
        _request_id="req_test",
        stop_details=extra.get("stop_details"),
    )


def test_esquema_de_salida_por_tipo() -> None:
    esquema = modelo_salida(T).model_json_schema()
    assert set(esquema["required"]) == set(CAMPOS_VALIDOS[T])
    assert modelo_salida(T) is modelo_salida(T)


def test_claude_envia_imagenes_esquema_y_respaldo_de_servidor() -> None:
    parsed = modelo_salida(T).model_validate(_salida())
    cliente, mensajes = _cliente(_respuesta(parsed=parsed))
    doc = ExtractorClaude(cliente, esfuerzo="high").extraer(T, PAGINAS, "TEXTO OCR")

    kw = mensajes.kwargs
    assert kw["model"] == "claude-opus-5-5"
    assert kw["betas"] == [BETA_RESPALDO]
    assert kw["fallbacks"] == "default"
    assert kw["thinking"] == {"type": "adaptive"}
    assert kw["output_config"] == {"effort": "high"}
    assert kw["output_format"] is modelo_salida(T)
    assert kw["system"] == INSTRUCCIONES_SISTEMA
    contenido = kw["messages"][0]["content"]
    assert [b["type"] for b in contenido] == ["image", "image", "text"]
    assert base64.b64decode(contenido[0]["source"]["data"]) == b"\x89PNG-1"
    assert "<ocr>\nTEXTO OCR\n</ocr>" in contenido[2]["text"]
    assert "temperature" not in kw

    assert doc.valor("totalPagar") == "38.75"
    assert doc.campos["totalPagar"].confianza == 0.93
    assert doc.extractor == "claude-opus-5-5"


def test_claude_normaliza_vacios_y_acota_confianza() -> None:
    parsed = modelo_salida(T).model_validate(_salida(confianza=1.4, nombreTitular="  "))
    cliente, _ = _cliente(_respuesta(parsed=parsed))
    doc = ExtractorClaude(cliente).extraer(T, PAGINAS, None)
    assert doc.campos["nombreTitular"].valor is None
    assert doc.campos["nombreTitular"].confianza == 0.0
    assert doc.campos["totalPagar"].confianza == 1.0


@pytest.mark.parametrize(
    ("respuesta", "mensaje"),
    [
        (_respuesta("refusal", stop_details=SimpleNamespace(category="cyber")), "rechazó"),
        (_respuesta("max_tokens"), "max_tokens"),
        (_respuesta("end_turn", parsed=None), "salida estructurada"),
        (anthropic.APIConnectionError(request=httpx.Request("POST", "https://api")), "API de Claude"),
    ],
)
def test_claude_convierte_fallos_en_extraccion_fallida(respuesta: Any, mensaje: str) -> None:
    cliente, _ = _cliente(respuesta)
    with pytest.raises(ExtraccionFallida, match=mensaje):
        ExtractorClaude(cliente).extraer(T, PAGINAS, None)


def test_claude_rechaza_formatos_de_imagen_no_admitidos() -> None:
    cliente, _ = _cliente(_respuesta())
    with pytest.raises(ExtraccionFallida, match="image/tiff"):
        ExtractorClaude(cliente).extraer(T, [ImagenDocumento(b"x", "image/tiff")], None)


def _local(manejador: Any) -> ExtractorLocal:
    cliente = httpx.Client(base_url="http://ollama:11434", transport=httpx.MockTransport(manejador))
    return ExtractorLocal(cliente, modelo="qwen2.5vl:7b")


def test_local_usa_api_nativa_de_ollama_con_esquema() -> None:
    recibido: dict[str, Any] = {}

    def manejador(request: httpx.Request) -> httpx.Response:
        recibido["url"] = str(request.url)
        recibido["cuerpo"] = json.loads(request.content)
        return httpx.Response(200, json={"message": {"role": "assistant", "content": json.dumps(_salida())}})

    doc = _local(manejador).extraer(T, PAGINAS, None)

    cuerpo = recibido["cuerpo"]
    assert recibido["url"] == "http://ollama:11434/api/chat"
    assert cuerpo["model"] == "qwen2.5vl:7b"
    assert cuerpo["stream"] is False
    assert cuerpo["format"] == modelo_salida(T).model_json_schema()
    assert len(cuerpo["messages"][1]["images"]) == 2
    assert "<ocr>" not in cuerpo["messages"][1]["content"]
    assert doc.valor("nombreTitular") == CAMPOS_VALIDOS[T]["nombreTitular"]
    assert doc.extractor == "qwen2.5vl:7b"


@pytest.mark.parametrize(
    "respuesta",
    [
        httpx.Response(500, text="error"),
        httpx.Response(200, json={"message": {"content": "no es json"}}),
        httpx.Response(200, json={"message": {"content": json.dumps({"otro": 1})}}),
        httpx.Response(200, json={"sin_mensaje": True}),
    ],
)
def test_local_convierte_fallos_en_extraccion_fallida(respuesta: httpx.Response) -> None:
    with pytest.raises(ExtraccionFallida, match=r"qwen2\.5vl"):
        _local(lambda _: respuesta).extraer(T, PAGINAS, None)


def test_local_sin_conexion() -> None:
    def manejador(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("sin red", request=request)

    with pytest.raises(ExtraccionFallida):
        _local(manejador).extraer(T, PAGINAS, None)


def test_la_instruccion_de_cedula_pide_conservar_el_digito_verificador() -> None:
    instruccion = instruccion_usuario(TipoDocumento.CEDULA, None)
    assert "dígito verificador" in instruccion
    assert "sin guiones" not in instruccion
    assert "conserva el dígito verificador" in INSTRUCCIONES_SISTEMA


@pytest.mark.parametrize(
    ("leido", "esperado"),
    [
        ("171003406-5", CEDULA_VALIDA),
        (" 171 003 406 5 ", CEDULA_VALIDA),
        (CEDULA_VALIDA, CEDULA_VALIDA),
        ("17100340", "17100340"),  # incompleta: la juzgan las reglas, no se completa
        ("CI 171003406-5", "CI 171003406-5"),  # con letras: se deja tal cual
    ],
)
def test_las_cedulas_se_devuelven_sin_separadores(leido: str, esperado: str) -> None:
    salida = {
        nombre: {"valor": leido if nombre == "cedula" else valor, "confianza": 0.95}
        for nombre, valor in CAMPOS_VALIDOS[TipoDocumento.CEDULA].items()
    }

    def manejador(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"message": {"role": "assistant", "content": json.dumps(salida)}})

    doc = _local(manejador).extraer(TipoDocumento.CEDULA, PAGINAS, None)
    assert doc.valor("cedula") == esperado
    assert doc.valor("nombreCompleto") == CAMPOS_VALIDOS[TipoDocumento.CEDULA]["nombreCompleto"]
