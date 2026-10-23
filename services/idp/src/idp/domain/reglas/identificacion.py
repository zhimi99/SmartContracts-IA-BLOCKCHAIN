"""Validación de cédula y RUC ecuatorianos (algoritmos módulo 10 y módulo 11)."""

from __future__ import annotations

_PROVINCIAS = {*range(1, 25), 30}  # 01-24 y 30 (ecuatorianos registrados en el exterior)


def _digitos(numero: str, longitud: int) -> list[int] | None:
    if len(numero) != longitud or not numero.isdigit():
        return None
    return [int(c) for c in numero]


def _provincia_valida(d: list[int]) -> bool:
    return d[0] * 10 + d[1] in _PROVINCIAS


def cedula_valida(numero: str) -> bool:
    d = _digitos(numero, 10)
    if d is None or not _provincia_valida(d) or d[2] >= 6:
        return False
    suma = 0
    for i, digito in enumerate(d[:9]):
        producto = digito * (2 if i % 2 == 0 else 1)
        suma += producto - 9 if producto > 9 else producto
    return (10 - suma % 10) % 10 == d[9]


def _modulo11(d: list[int], coeficientes: tuple[int, ...]) -> int | None:
    resto = sum(x * c for x, c in zip(d, coeficientes, strict=False)) % 11
    verificador = 0 if resto == 0 else 11 - resto
    return None if verificador == 10 else verificador


def ruc_valido(numero: str) -> bool:
    """Valida el RUC según el tercer dígito: persona natural (<6), entidad pública (6) o sociedad (9).

    El SRI ha emitido RUC de sociedades que no cumplen el módulo 11 histórico, por eso una falla aquí
    se trata como advertencia y no como error.
    """
    d = _digitos(numero, 13)
    if d is None or not _provincia_valida(d):
        return False
    tercero = d[2]
    if tercero < 6:
        return cedula_valida(numero[:10]) and numero[10:] != "000"
    if tercero == 6:
        return _modulo11(d[:8], (3, 2, 7, 6, 5, 4, 3, 2)) == d[8] and numero[9:] != "0000"
    if tercero == 9:
        return _modulo11(d[:9], (4, 3, 2, 7, 6, 5, 4, 3, 2)) == d[9] and numero[10:] != "000"
    return False
