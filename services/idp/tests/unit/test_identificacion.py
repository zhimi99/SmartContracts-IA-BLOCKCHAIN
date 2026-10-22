import pytest

from idp.domain.reglas.identificacion import cedula_valida, ruc_valido


@pytest.mark.parametrize("numero", ["1710034065", "0923456784", "0102030400", "3000000012"])
def test_cedulas_validas(numero: str) -> None:
    assert cedula_valida(numero)


@pytest.mark.parametrize(
    ("numero", "motivo"),
    [
        ("1710034064", "dígito verificador"),
        ("2510034065", "provincia 25 inexistente"),
        ("0010034065", "provincia 00"),
        ("1760034065", "tercer dígito >= 6"),
        ("171003406", "longitud"),
        ("17100340651", "longitud"),
        ("17100340a5", "no numérico"),
        ("", "vacía"),
    ],
)
def test_cedulas_invalidas(numero: str, motivo: str) -> None:
    assert not cedula_valida(numero), motivo


@pytest.mark.parametrize(
    "numero",
    [
        "1710034065001",  # persona natural
        "1790011674001",  # sociedad privada (módulo 11)
        "1760001550001",  # entidad pública (módulo 11)
    ],
)
def test_rucs_validos(numero: str) -> None:
    assert ruc_valido(numero)


@pytest.mark.parametrize(
    "numero",
    [
        "1710034065000",  # establecimiento 000
        "1790011675001",  # verificador de sociedad
        "1760001560001",  # verificador de entidad pública
        "1760001550000",  # establecimiento público 0000
        "1770011674001",  # tercer dígito 7 no existe
        "179001167400",  # longitud
    ],
)
def test_rucs_invalidos(numero: str) -> None:
    assert not ruc_valido(numero)
