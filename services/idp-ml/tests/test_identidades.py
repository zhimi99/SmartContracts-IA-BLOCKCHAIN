from __future__ import annotations

import random
from datetime import date

import pytest
from idp.domain.reglas.identificacion import cedula_valida, ruc_valido

from idp_ml.sintetico import formatos
from idp_ml.sintetico.identidades import (
    cedula_con_verificador_erroneo,
    generar_cedula,
    generar_inmueble,
    generar_persona,
    generar_ruc_sociedad,
    monto,
)


def test_las_cedulas_generadas_son_validas_y_la_alterada_no() -> None:
    rng = random.Random(1)
    for _ in range(200):
        cedula = generar_cedula(rng)
        assert cedula_valida(cedula)
        alterada = cedula_con_verificador_erroneo(cedula, rng)
        assert alterada[:9] == cedula[:9]
        assert not cedula_valida(alterada)


def test_ruc_de_sociedad_valido() -> None:
    rng = random.Random(2)
    assert all(ruc_valido(generar_ruc_sociedad(rng)) for _ in range(100))


def test_persona_con_edad_en_el_rango() -> None:
    referencia = date(2026, 11, 15)
    persona = generar_persona(random.Random(3), referencia, edad=(30, 30))
    assert 30 <= (referencia - persona.fecha_nacimiento).days // 365 <= 31
    assert persona.nombre_completo.startswith(persona.apellidos)
    assert persona.nombre_natural.endswith(persona.apellidos)


def test_inmueble_en_bemani() -> None:
    inmueble = generar_inmueble(random.Random(4))
    assert inmueble.direccion.startswith("BEMANI")
    assert inmueble.clave_catastral.startswith("13-")


def test_monto_con_dos_decimales_en_el_rango() -> None:
    rng = random.Random(5)
    valores = [float(monto(rng, 100, 200)) for _ in range(50)]
    assert all(100 <= v <= 200 for v in valores)


@pytest.mark.parametrize(
    ("valor", "esperado"),
    [
        ("0.00", "CERO 00/100"),
        ("100.00", "CIEN 00/100"),
        ("450.00", "CUATROCIENTOS CINCUENTA 00/100"),
        ("1250.50", "MIL DOSCIENTOS CINCUENTA 50/100"),
    ],
)
def test_monto_en_letras(valor: str, esperado: str) -> None:
    assert formatos.en_letras(valor).startswith(esperado)
