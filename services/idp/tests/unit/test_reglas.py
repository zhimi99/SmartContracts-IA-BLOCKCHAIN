import pytest

from idp.domain.modelos import (
    ContextoValidacion,
    DatosDeclarados,
    Decision,
    Hallazgo,
    Severidad,
    TextoOcr,
    TipoDocumento,
)
from idp.domain.politica import PoliticaValidacion
from idp.domain.reglas.motor import evaluar
from idp.domain.reglas.texto import normalizar, similitud_nombres
from tests.apoyo import CAMPOS_VALIDOS, CEDULA_VALIDA, HOY, documento

POLITICA = PoliticaValidacion()


def _evaluar(doc, **contexto) -> list[Hallazgo]:  # type: ignore[no-untyped-def]
    return evaluar(doc, ContextoValidacion(fecha_referencia=HOY, **contexto), POLITICA)


def _por_campo(hallazgos: list[Hallazgo]) -> dict[str, Severidad]:
    return {h.campo: h.severidad for h in hallazgos}


@pytest.mark.parametrize("tipo", list(TipoDocumento))
def test_documento_correcto_se_aprueba(tipo: TipoDocumento) -> None:
    doc = documento(tipo)
    hallazgos = _evaluar(doc)
    assert hallazgos == []
    assert POLITICA.decidir(doc, hallazgos) == (Decision.APROBADO, 0.97)


def test_campo_obligatorio_faltante_va_a_revision() -> None:
    doc = documento(TipoDocumento.CEDULA, fechaExpiracion=None)
    hallazgos = _evaluar(doc)
    assert _por_campo(hallazgos) == {"fechaExpiracion": Severidad.ADVERTENCIA}
    assert POLITICA.decidir(doc, hallazgos)[0] is Decision.REVISION_HUMANA


def test_campo_opcional_faltante_no_genera_hallazgo() -> None:
    assert _evaluar(documento(TipoDocumento.ROL_DE_PAGOS, rucEmpleador=None)) == []


def test_cedula_invalida_con_alta_confianza_rechaza() -> None:
    doc = documento(TipoDocumento.CEDULA, cedula="1710034064")
    hallazgos = _evaluar(doc)
    assert _por_campo(hallazgos) == {"cedula": Severidad.ERROR}
    decision, score = POLITICA.decidir(doc, hallazgos)
    assert decision is Decision.RECHAZADO
    assert score <= POLITICA.tope_score_con_error


def test_cedula_invalida_con_baja_confianza_es_posible_mala_lectura() -> None:
    doc = documento(TipoDocumento.CEDULA, confianza=0.7, cedula="1710034064")
    assert _por_campo(_evaluar(doc))["cedula"] is Severidad.ADVERTENCIA


def test_ruc_invalido_solo_advierte() -> None:
    hallazgos = _evaluar(documento(TipoDocumento.ROL_DE_PAGOS, rucEmpleador="1790011675001"))
    assert _por_campo(hallazgos) == {"rucEmpleador": Severidad.ADVERTENCIA}


@pytest.mark.parametrize(
    ("campo", "valor"),
    [
        ("canonMensual", "450,00"),
        ("canonMensual", "0"),
        ("fechaInicio", "01/02/2027"),
        ("fechaFin", "2027-13-01"),
    ],
)
def test_formatos_invalidos(campo: str, valor: str) -> None:
    hallazgos = _evaluar(documento(TipoDocumento.CONTRATO_ARRIENDO, **{campo: valor}))
    assert _por_campo(hallazgos)[campo] is Severidad.ERROR


def test_periodo_invalido() -> None:
    hallazgos = _evaluar(documento(TipoDocumento.ROL_DE_PAGOS, periodo="diciembre 2026"))
    assert _por_campo(hallazgos)["periodo"] is Severidad.ERROR


def test_cedula_caducada() -> None:
    hallazgos = _evaluar(documento(TipoDocumento.CEDULA, fechaExpiracion="2027-01-14"))
    assert _por_campo(hallazgos) == {"fechaExpiracion": Severidad.ERROR}


def test_menor_de_edad() -> None:
    hallazgos = _evaluar(documento(TipoDocumento.CEDULA, fechaNacimiento="2009-01-16"))
    assert _por_campo(hallazgos) == {"fechaNacimiento": Severidad.ERROR}


def test_cumple_18_hoy_es_mayor_de_edad() -> None:
    assert _evaluar(documento(TipoDocumento.CEDULA, fechaNacimiento="2009-01-15")) == []


def test_contrato_con_fin_anterior_al_inicio() -> None:
    hallazgos = _evaluar(documento(TipoDocumento.CONTRATO_ARRIENDO, fechaFin="2027-01-31"))
    assert _por_campo(hallazgos) == {"fechaFin": Severidad.ERROR}


@pytest.mark.parametrize(
    ("tipo", "fecha"),
    [
        (TipoDocumento.PLANILLA_SERVICIOS, "2026-10-01"),
        (TipoDocumento.CERTIFICADO_PROPIEDAD, "2026-09-01"),
        (TipoDocumento.PLANILLA_SERVICIOS, "2027-02-01"),
    ],
)
def test_documentos_vencidos_o_futuros(tipo: TipoDocumento, fecha: str) -> None:
    assert _por_campo(_evaluar(documento(tipo, fechaEmision=fecha))) == {
        "fechaEmision": Severidad.ADVERTENCIA
    }


@pytest.mark.parametrize("periodo", ["2026-09", "2027-03"])
def test_rol_fuera_de_ventana(periodo: str) -> None:
    hallazgos = _evaluar(documento(TipoDocumento.ROL_DE_PAGOS, periodo=periodo))
    assert _por_campo(hallazgos) == {"periodo": Severidad.ADVERTENCIA}


def test_identificacion_distinta_a_la_declarada_rechaza() -> None:
    declarado = DatosDeclarados(identificacion="0923456784")
    hallazgos = _evaluar(documento(TipoDocumento.CEDULA), declarado=declarado)
    assert _por_campo(hallazgos) == {"cedula": Severidad.ERROR}


@pytest.mark.parametrize(
    ("declarado", "esperado"),
    [
        ("María José Pérez López", None),  # orden distinto y tildes
        ("Maria Jose Peres Lopes", None),  # error menor de digitación
        ("Maria Perez Lopez", Severidad.ADVERTENCIA),  # falta el segundo nombre
        ("Juan Carlos Mendoza Ruiz", Severidad.ERROR),
    ],
)
def test_coherencia_de_nombre(declarado: str, esperado: Severidad | None) -> None:
    datos = DatosDeclarados(nombre_completo=declarado, identificacion=CEDULA_VALIDA)
    hallazgos = _evaluar(documento(TipoDocumento.CEDULA), declarado=datos)
    assert _por_campo(hallazgos).get("nombreCompleto") is esperado


def test_baja_confianza_y_discrepancia_van_a_revision() -> None:
    doc = documento(TipoDocumento.PLANILLA_SERVICIOS, confianza=0.5)
    hallazgos = _evaluar(doc)
    assert {h.severidad for h in hallazgos} == {Severidad.ADVERTENCIA}
    assert len(hallazgos) == len(CAMPOS_VALIDOS[TipoDocumento.PLANILLA_SERVICIOS])
    assert POLITICA.decidir(doc, hallazgos)[0] is Decision.REVISION_HUMANA


def test_anclaje_ocr_detecta_valores_que_no_estan_en_el_documento() -> None:
    texto = "REPUBLICA DEL ECUADOR CEDULA 171003406-5 PEREZ LOPEZ MARIA JOSE NACIMIENTO 20 MAY 1990"
    doc = documento(TipoDocumento.CEDULA)
    assert _evaluar(doc, texto_ocr=TextoOcr(texto, 0.9)) == []

    inventado = documento(TipoDocumento.CEDULA, nombreCompleto="PÉREZ LÓPEZ ANA LUCÍA")
    hallazgos = _evaluar(inventado, texto_ocr=TextoOcr(texto, 0.9))
    assert _por_campo(hallazgos) == {"nombreCompleto": Severidad.ADVERTENCIA}


def test_anclaje_ocr_se_omite_si_el_ocr_no_es_confiable() -> None:
    inventado = documento(TipoDocumento.CEDULA, nombreCompleto="OTRO NOMBRE")
    assert _evaluar(inventado, texto_ocr=TextoOcr("ruido", 0.2)) == []


def test_score_penaliza_cada_advertencia() -> None:
    doc = documento(TipoDocumento.CEDULA, confianza=0.9)
    advertencias = [Hallazgo("x", Severidad.ADVERTENCIA, "a")] * 2
    assert POLITICA.decidir(doc, advertencias) == (Decision.REVISION_HUMANA, round(0.9 * 0.9**2, 4))


def test_score_bajo_sin_hallazgos_va_a_revision() -> None:
    doc = documento(TipoDocumento.CEDULA, confianza=0.8)
    assert POLITICA.decidir(doc, []) == (Decision.REVISION_HUMANA, 0.8)


def test_normalizacion_de_texto() -> None:
    assert normalizar("  Pérez-López,  maría  ") == "PEREZ LOPEZ MARIA"
    assert similitud_nombres("PÉREZ LÓPEZ MARÍA", "maria perez lopez") == 1.0
    assert similitud_nombres("", "x") == 0.0
