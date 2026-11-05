import pytest
from fastapi.testclient import TestClient

from idp import contenedor
from idp.api.main import crear_app_desde_entorno
from idp.application.extractores_compuestos import ExtractorConRespaldo, ExtractorConsenso
from idp.config import Configuracion
from idp.contenedor import construir_caso_uso, construir_extractor, construir_ocr
from idp.infrastructure.extractores.claude import ExtractorClaude
from idp.infrastructure.extractores.local import ExtractorLocal
from tests.apoyo import OcrFake


@pytest.fixture
def entorno(monkeypatch: pytest.MonkeyPatch, clave_privada: str) -> None:
    monkeypatch.setenv("IDP_FIRMANTE_CLAVE_PRIVADA", clave_privada)
    monkeypatch.setenv("IDP_TOKEN_SERVICIO", "t")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-prueba")  # el cliente se crea, nunca se llama


@pytest.mark.usefixtures("entorno")
@pytest.mark.parametrize(
    ("estrategia", "clase", "version"),
    [
        ("claude", ExtractorClaude, "claude-opus-5-5"),
        ("local", ExtractorLocal, "qwen2.5vl:7b"),
        ("respaldo", ExtractorConRespaldo, "qwen2.5vl:7b>claude-opus-5-5"),
        ("consenso", ExtractorConsenso, "claude-opus-5-5+qwen2.5vl:7b"),
    ],
)
def test_estrategias_de_extraccion(
    monkeypatch: pytest.MonkeyPatch, estrategia: str, clase: type, version: str
) -> None:
    monkeypatch.setenv("IDP_EXTRACTOR", estrategia)
    cfg = Configuracion()
    extractor = construir_extractor(cfg)
    assert isinstance(extractor, clase)
    assert extractor.version == version
    assert len(construir_caso_uso(cfg).model_version.encode()) <= 32


@pytest.mark.usefixtures("entorno")
def test_sin_ocr_por_defecto() -> None:
    assert construir_ocr(Configuracion()) is None


@pytest.mark.usefixtures("entorno")
def test_modelos_de_texto_vacios_quedan_desactivados(monkeypatch: pytest.MonkeyPatch) -> None:
    # Como en .env.example: la variable presente pero vacía no activa la política v3.
    monkeypatch.setenv("IDP_MODELOS_TEXTO", "")
    monkeypatch.setenv("IDP_FORENSE", "true")
    cfg = Configuracion()
    assert cfg.modelos_texto is None
    assert construir_caso_uso(cfg).model_version.endswith("/p2")


@pytest.mark.usefixtures("entorno")
def test_model_version_demasiado_largo_falla_al_arrancar(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("IDP_LOCAL_MODELO", "un-modelo-local-con-nombre-muy-largo:70b")
    with pytest.raises(ValueError, match="32 bytes"):
        construir_caso_uso(Configuracion())


def test_configuracion_exige_clave_y_token(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("IDP_FIRMANTE_CLAVE_PRIVADA", raising=False)
    monkeypatch.delenv("IDP_TOKEN_SERVICIO", raising=False)
    with pytest.raises(ValueError, match="firmante_clave_privada"):
        Configuracion(_env_file=None)  # type: ignore[call-arg]


@pytest.mark.usefixtures("entorno")
def test_app_desde_entorno() -> None:
    assert TestClient(crear_app_desde_entorno()).get("/salud").status_code == 200


@pytest.mark.usefixtures("entorno")
def test_forense_activa_la_politica_v2(monkeypatch: pytest.MonkeyPatch) -> None:
    assert construir_caso_uso(Configuracion()).model_version.endswith("/p1")
    monkeypatch.setenv("IDP_FORENSE", "true")
    caso = construir_caso_uso(Configuracion())
    assert caso.model_version == "qwen2.5vl:7b>claude-opus-5-5/p2"
    assert len(caso.model_version.encode()) <= 32


@pytest.mark.usefixtures("entorno")
def test_modelos_de_texto_activan_la_politica_v3(monkeypatch: pytest.MonkeyPatch) -> None:
    from pathlib import Path

    modelos = Path(__file__).parent.parent / "fixtures" / "modelos"
    monkeypatch.setenv("IDP_MODELOS_TEXTO", str(modelos))
    with pytest.raises(ValueError, match="IDP_FORENSE"):
        construir_caso_uso(Configuracion())
    monkeypatch.setenv("IDP_FORENSE", "true")
    with pytest.raises(ValueError, match="IDP_OCR"):
        construir_caso_uso(Configuracion())
    monkeypatch.setattr(contenedor, "construir_ocr", lambda cfg: OcrFake("texto"))
    caso = construir_caso_uso(Configuracion())
    assert caso.model_version == "qwen2.5vl:7b>claude-opus-5-5/p3"
