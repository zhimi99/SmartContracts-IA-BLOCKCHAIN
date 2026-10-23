import pytest

from idp.application.extractores_compuestos import ExtractorConRespaldo, ExtractorConsenso
from idp.domain.errores import ExtraccionFallida
from idp.domain.modelos import ImagenDocumento, TipoDocumento
from tests.apoyo import ExtractorFake, documento

PAGINAS = [ImagenDocumento(b"png")]
T = TipoDocumento.CEDULA


def test_respaldo_no_se_usa_si_el_primario_es_confiable() -> None:
    primario = ExtractorFake(documento(T, confianza=0.9, fuente="local"), "local")
    respaldo = ExtractorFake(documento(T, fuente="claude"), "claude")
    resultado = ExtractorConRespaldo(primario, respaldo).extraer(T, PAGINAS, None)
    assert resultado.extractor == "local"
    assert respaldo.llamadas == []


def test_respaldo_se_usa_si_el_primario_duda() -> None:
    primario = ExtractorFake(documento(T, confianza=0.5, fuente="local"), "local")
    respaldo = ExtractorFake(documento(T, fuente="claude"), "claude")
    assert ExtractorConRespaldo(primario, respaldo).extraer(T, PAGINAS, "ocr").extractor == "claude"
    assert respaldo.llamadas == [(T, 1, "ocr")]


def test_respaldo_se_usa_si_el_primario_falla(fallo: ExtraccionFallida) -> None:
    extractor = ExtractorConRespaldo(ExtractorFake(fallo, "local"), ExtractorFake(documento(T), "claude"))
    assert extractor.extraer(T, PAGINAS, None).extractor == "fake"
    assert extractor.version == "local>claude"


def test_consenso_refuerza_confianza_cuando_coinciden() -> None:
    a = ExtractorFake(documento(T, confianza=0.9), "claude")
    b = ExtractorFake(documento(T, confianza=0.8, nombreCompleto="perez lopez maria jose"), "local")
    resultado = ExtractorConsenso(a, b).extraer(T, PAGINAS, None)
    nombre = resultado.campos["nombreCompleto"]
    assert nombre.confianza == pytest.approx(1 - 0.1 * 0.2)
    assert not nombre.discrepancia
    assert resultado.extractor == "claude+local"


def test_consenso_marca_discrepancias() -> None:
    a = ExtractorFake(documento(T, confianza=0.9), "claude")
    b = ExtractorFake(documento(T, confianza=0.7, cedula="1710034063"), "local")
    cedula = ExtractorConsenso(a, b).extraer(T, PAGINAS, None).campos["cedula"]
    assert cedula.discrepancia
    assert cedula.valor == "1710034065"
    assert cedula.confianza == pytest.approx(0.35)


def test_consenso_con_campo_hallado_por_uno_solo() -> None:
    a = ExtractorFake(documento(T, confianza=0.9, fechaExpiracion=None), "claude")
    b = ExtractorFake(documento(T, confianza=0.8), "local")
    campo = ExtractorConsenso(a, b).extraer(T, PAGINAS, None).campos["fechaExpiracion"]
    assert campo.valor == "2031-05-20"
    assert campo.discrepancia
    assert campo.confianza == pytest.approx(0.4)


def test_consenso_degrada_a_un_extractor_si_el_otro_falla(fallo: ExtraccionFallida) -> None:
    resultado = ExtractorConsenso(ExtractorFake(fallo), ExtractorFake(documento(T, fuente="local"))).extraer(
        T, PAGINAS, None
    )
    assert resultado.extractor == "local"


def test_consenso_falla_si_ambos_fallan(fallo: ExtraccionFallida) -> None:
    with pytest.raises(ExtraccionFallida):
        ExtractorConsenso(ExtractorFake(fallo), ExtractorFake(fallo)).extraer(T, PAGINAS, None)
