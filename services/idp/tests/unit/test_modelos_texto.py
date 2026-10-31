"""Clasificador y NER verificador: lectura de valores impresos, reglas de la política v3, caso de uso y
adaptadores ONNX (con los modelos diminutos de `tests/fixtures/modelos`, ver `generar.py`)."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest

from idp.application.validar_documento import SolicitudValidacion, ValidarDocumento
from idp.domain.campos import TipoCampo
from idp.domain.comprension import ClasificacionTipo, ComprensionTexto, EntidadReconocida
from idp.domain.modelos import ContextoValidacion, Decision, Severidad, TipoDocumento
from idp.domain.politica import POLITICA_V2, POLITICA_V3, PoliticaValidacion
from idp.domain.reglas.lectura import (
    coincide,
    coincide_alguna,
    contradice,
    fecha_impresa,
    lectura_completa,
    monto_impreso,
    periodo_impreso,
)
from idp.domain.reglas.motor import evaluar
from idp.infrastructure.firmante_eip712 import FirmanteEip712
from tests.apoyo import (
    AHORA,
    CEDULA_VALIDA,
    HOY,
    ClasificadorFake,
    ExtractorFake,
    ForenseFake,
    OcrFake,
    PreprocesadorFake,
    ReconocedorFake,
    documento,
)

MODELOS = Path(__file__).parent.parent / "fixtures" / "modelos"


@pytest.mark.parametrize(
    ("impreso", "esperado"),
    [
        ("2026-03-03", date(2026, 3, 3)),
        ("03/03/2026", date(2026, 3, 3)),
        ("3-3-2026", date(2026, 3, 3)),
        ("3 de marzo de 2026", date(2026, 3, 3)),
        ("03 MAR 2026", date(2026, 3, 3)),
        ("1 de setiembre de 2026", date(2026, 9, 1)),
        ("Válido hasta 15 SEP. 2030", date(2030, 9, 15)),
        ("31/02/2026", None),
        ("sin fecha", None),
    ],
)
def test_fecha_impresa(impreso: str, esperado: date | None) -> None:
    assert fecha_impresa(impreso) == esperado


@pytest.mark.parametrize(
    ("impreso", "esperado"),
    [("2026-03", (2026, 3)), ("03/2026", (2026, 3)), ("MARZO 2026", (2026, 3)), ("13/2026", None)],
)
def test_periodo_impreso(impreso: str, esperado: tuple[int, int] | None) -> None:
    assert periodo_impreso(impreso) == esperado


@pytest.mark.parametrize(
    ("impreso", "esperado"),
    [
        ("$ 1,250.50", Decimal("1250.50")),
        ("USD 1.250,50", Decimal("1250.50")),
        ("1250.50", Decimal("1250.50")),
        ("$ 725", Decimal("725.00")),
        ("$ 1.250", Decimal("1250.00")),
        ("USD", None),
    ],
)
def test_monto_impreso(impreso: str, esperado: Decimal | None) -> None:
    assert monto_impreso(impreso) == esperado


@pytest.mark.parametrize(
    ("tipo", "valor", "impreso", "esperado"),
    [
        (TipoCampo.CEDULA, CEDULA_VALIDA, "171003406-5", True),
        (TipoCampo.CEDULA, CEDULA_VALIDA, "1710034066", False),
        (TipoCampo.FECHA, "2031-05-20", "20 de mayo de 2031", True),
        (TipoCampo.FECHA, "2031-05-20", "20/05/2032", False),
        (TipoCampo.PERIODO, "2026-10", "OCTUBRE 2026", True),
        (TipoCampo.MONTO, "450.00", "$ 450,00", True),
        (TipoCampo.MONTO, "450.00", "$ 540.00", False),
        (TipoCampo.MONTO, "abc", "$ 540.00", False),
        (TipoCampo.NOMBRE, "PÉREZ LÓPEZ MARÍA JOSÉ", "MARIA JOSE PEREZ LOPEZ", True),
        (TipoCampo.NOMBRE, "PÉREZ LÓPEZ MARÍA JOSÉ", "ANDRADE VERA LUIS", False),
        (TipoCampo.NOMBRE, "PÉREZ LÓPEZ MARÍA JOSÉ", "PÉREZ LÓPEZ MARÍA", True),
    ],
)
def test_coincide_segun_el_tipo_de_campo(tipo: TipoCampo, valor: str, impreso: str, esperado: bool) -> None:
    assert coincide(tipo, valor, impreso) is esperado


def test_confianzas_fuera_de_rango() -> None:
    with pytest.raises(ValueError):
        ClasificacionTipo(TipoDocumento.CEDULA, 1.2)
    with pytest.raises(ValueError):
        EntidadReconocida("cedula", "1", -0.1)


def _contexto(comprension: ComprensionTexto) -> ContextoValidacion:
    return ContextoValidacion(fecha_referencia=HOY, comprension=comprension)


def test_coincide_alguna_prueba_las_lecturas_unidas() -> None:
    assert coincide_alguna(
        TipoCampo.NOMBRE, "ELENA NATALY CEVALLOS ARIAS", ["ELENA", "NATALY CEVALLOS ARIAS"]
    )
    assert coincide_alguna(TipoCampo.FECHA, "2030-01-28", ["28/", "01/2030"])
    assert coincide_alguna(TipoCampo.CEDULA, "1710034065", ["1710034065"])
    assert not coincide_alguna(TipoCampo.CEDULA, "1710034065", ["1710", "0923456784"])
    assert not coincide_alguna(TipoCampo.MONTO, "380.00", [])


@pytest.mark.parametrize(
    ("tipo", "impreso", "esperado"),
    [
        (TipoCampo.CEDULA, "171003406-5", True),
        (TipoCampo.CEDULA, "8061750", False),
        (TipoCampo.RUC, "1790012345001", True),
        (TipoCampo.FECHA, "28 JUL 2029", True),
        (TipoCampo.FECHA, "2026-09-", False),
        (TipoCampo.PERIODO, "OCTUBRE 2026", True),
        (TipoCampo.MONTO, "$ 380.00", True),
        (TipoCampo.MONTO, "USD", False),
        (TipoCampo.NOMBRE, "NATALY CEVALLOS", True),
        (TipoCampo.NOMBRE, "200467849", False),
        (TipoCampo.NOMBRE, "ELENA", False),
    ],
)
def test_lectura_completa(tipo: TipoCampo, impreso: str, esperado: bool) -> None:
    assert lectura_completa(tipo, impreso) is esperado


def test_un_trozo_no_contradice_pero_otro_valor_completo_si() -> None:
    assert not contradice(TipoCampo.FECHA, "2026-09-01", ["2026-09-"])
    assert contradice(TipoCampo.FECHA, "2026-09-01", ["30-09-2027"])
    assert not contradice(TipoCampo.CEDULA, CEDULA_VALIDA, [])
    assert not contradice(TipoCampo.CEDULA, CEDULA_VALIDA, [CEDULA_VALIDA, "0923456784"])


def test_reglas_v3_tipo_distinto_y_ner_que_lee_otro_valor() -> None:
    doc = documento(TipoDocumento.CEDULA)
    comprension = ComprensionTexto(
        ClasificacionTipo(TipoDocumento.PLANILLA_SERVICIOS, 0.93),
        (
            EntidadReconocida("cedula", "0923456784", 0.9),  # otra cédula: el extractor pudo alucinar
            EntidadReconocida("fechaExpiracion", "20 MAY 2031", 0.9),  # coincide
            EntidadReconocida("nombreCompleto", "OTRO NOMBRE", 0.3),  # poco segura: no se contrasta
        ),
    )
    assert evaluar(doc, _contexto(comprension), POLITICA_V2) == []
    hallazgos = evaluar(doc, _contexto(comprension), POLITICA_V3)
    assert [(h.campo, h.severidad) for h in hallazgos] == [
        ("documento", Severidad.ADVERTENCIA),
        ("cedula", Severidad.ADVERTENCIA),
    ]
    assert "PLANILLA_SERVICIOS" in hallazgos[0].mensaje
    assert POLITICA_V3.decidir(doc, hallazgos)[0] is Decision.REVISION_HUMANA


def test_reglas_v3_sin_hallazgos_si_todo_coincide() -> None:
    doc = documento(TipoDocumento.CEDULA)
    comprension = ComprensionTexto(
        ClasificacionTipo(TipoDocumento.CEDULA, 0.99),
        (EntidadReconocida("cedula", "171003406-5", 0.95), EntidadReconocida("cedula", "0923456784", 0.95)),
    )
    # Basta con que una lectura del campo coincida: la cédula puede aparecer impresa dos veces.
    assert evaluar(doc, _contexto(comprension), POLITICA_V3) == []
    # Un tipo distinto pero dudoso tampoco se reporta.
    dudoso = ComprensionTexto(ClasificacionTipo(TipoDocumento.ROL_DE_PAGOS, 0.6))
    assert evaluar(doc, _contexto(dudoso), POLITICA_V3) == []


def _caso(
    clave: str,
    politica: PoliticaValidacion = POLITICA_V3,
    ocr: OcrFake | None = None,
    clasificador: ClasificadorFake | None = None,
    reconocedor: ReconocedorFake | None = None,
    forense: ForenseFake | None = None,
) -> ValidarDocumento:
    return ValidarDocumento(
        preprocesador=PreprocesadorFake(),
        extractor=ExtractorFake(documento(TipoDocumento.CEDULA), version="claude-opus-5-5"),
        firmante=FirmanteEip712(clave, 1337),
        politica=politica,
        ocr=ocr,
        reloj=lambda: AHORA,
        forense=forense,
        clasificador=clasificador,
        reconocedor=reconocedor,
    )


def test_caso_de_uso_v3_pasa_el_texto_ocr_a_los_modelos(clave_privada: str) -> None:
    clasificador = ClasificadorFake(TipoDocumento.CEDULA)
    reconocedor = ReconocedorFake(EntidadReconocida("cedula", "0923456784", 0.9))
    caso = _caso(
        clave_privada, POLITICA_V3, OcrFake("CÉDULA 0923456784"), clasificador, reconocedor, ForenseFake()
    )
    firmado = caso.ejecutar(SolicitudValidacion(TipoDocumento.CEDULA, b"x", "image/jpeg"))
    assert clasificador.textos == reconocedor.textos == ["CÉDULA 0923456784"]
    assert firmado.resultado.model_version == "claude-opus-5-5/p3"
    assert any(h.campo == "cedula" and "NER" in h.mensaje for h in firmado.resultado.hallazgos)
    assert firmado.resultado.decision is Decision.REVISION_HUMANA


def test_caso_de_uso_v3_sin_texto_confiable_no_consulta_los_modelos(clave_privada: str) -> None:
    clasificador, reconocedor = ClasificadorFake(TipoDocumento.ROL_DE_PAGOS), ReconocedorFake()
    caso = _caso(clave_privada, POLITICA_V3, OcrFake("ruido", 0.2), clasificador, reconocedor, ForenseFake())
    caso.ejecutar(SolicitudValidacion(TipoDocumento.CEDULA, b"x", "image/jpeg"))
    assert clasificador.textos == reconocedor.textos == []


@pytest.mark.parametrize(
    ("politica", "con_ocr", "con_modelos"),
    [(POLITICA_V3, True, False), (POLITICA_V3, False, True), (POLITICA_V2, True, True)],
)
def test_politica_v3_ocr_y_modelos_van_juntos(
    clave_privada: str, politica: PoliticaValidacion, con_ocr: bool, con_modelos: bool
) -> None:
    with pytest.raises(ValueError, match="política v3"):
        _caso(
            clave_privada,
            politica,
            OcrFake("x") if con_ocr else None,
            ClasificadorFake(TipoDocumento.CEDULA) if con_modelos else None,
            ReconocedorFake() if con_modelos else None,
            ForenseFake(),
        )


def test_adaptadores_onnx_con_ventanas() -> None:
    from idp.infrastructure.modelos_texto import ClasificadorTipoOnnx, ReconocedorEntidadesOnnx

    clasificador = ClasificadorTipoOnnx(MODELOS / "clasificador")
    assert clasificador.version == "clasificacion-prueba"
    assert clasificador.clasificar("JUAN PEREZ CI 1710034065").tipo is TipoDocumento.CEDULA
    contrato = clasificador.clasificar("CONTRATO DE JUAN")
    assert contrato.tipo is TipoDocumento.CONTRATO_ARRIENDO and contrato.confianza > 0.9

    reconocedor = ReconocedorEntidadesOnnx(MODELOS / "ner")
    # 12 palabras con ventanas de 8 tokens (6 sin los especiales) que se solapan en 2.
    texto = "DE DE DE DE JUAN PEREZ DE CI 1710034065 DE JUAN PEREZ"
    entidades = reconocedor.reconocer(texto)
    assert [(e.campo, e.texto) for e in entidades] == [
        ("nombreCompleto", "JUAN PEREZ"),
        ("cedula", "1710034065"),
        ("nombreCompleto", "JUAN PEREZ"),
    ]
    assert all(0.9 < e.confianza <= 1.0 for e in entidades)
    assert reconocedor.reconocer("") == ()


def test_adaptador_onnx_rechaza_un_modelo_de_otra_tarea() -> None:
    from idp.infrastructure.modelos_texto import ReconocedorEntidadesOnnx

    with pytest.raises(ValueError, match="clasificacion"):
        ReconocedorEntidadesOnnx(MODELOS / "clasificador")


def test_ner_une_trozos_de_una_palabra_y_completa_sus_bordes() -> None:
    from idp.infrastructure.modelos_texto import ReconocedorEntidadesOnnx

    reconocedor = ReconocedorEntidadesOnnx(MODELOS / "ner")
    indice = {e: i for i, e in enumerate(reconocedor._modelo.etiquetas)}
    texto = "CI 1648061750 DE 2026-09-01"

    def token(inicio: int, fin: int, etiqueta: str) -> tuple[tuple[int, int], tuple[int, float]]:
        return (inicio, fin), (indice[etiqueta], 0.9)

    # «164» quedó fuera (O) y «2026-09-» y «01» salieron como dos inicios pegados.
    tokens = [
        token(0, 2, "O"),
        token(3, 6, "O"),
        token(6, 13, "B-cedula"),
        token(14, 16, "O"),
        token(17, 25, "B-nombreCompleto"),
        token(25, 27, "B-nombreCompleto"),
    ]
    entidades = reconocedor._unir(texto, tokens)
    assert [(e.campo, e.texto) for e in entidades] == [
        ("cedula", "1648061750"),
        ("nombreCompleto", "2026-09-01"),
    ]
    # Dos inicios separados por un espacio son dos entidades.
    separados = reconocedor._unir(
        "JUAN PEREZ", [token(0, 4, "B-nombreCompleto"), token(5, 10, "B-nombreCompleto")]
    )
    assert [e.texto for e in separados] == ["JUAN", "PEREZ"]
