"""Formas de imprimir fechas, periodos y montos. Las etiquetas guardan siempre el valor normalizado."""

from __future__ import annotations

import random
from datetime import date

MESES = (
    "ENERO",
    "FEBRERO",
    "MARZO",
    "ABRIL",
    "MAYO",
    "JUNIO",
    "JULIO",
    "AGOSTO",
    "SEPTIEMBRE",
    "OCTUBRE",
    "NOVIEMBRE",
    "DICIEMBRE",
)
UNIDADES = (
    "",
    "UNO",
    "DOS",
    "TRES",
    "CUATRO",
    "CINCO",
    "SEIS",
    "SIETE",
    "OCHO",
    "NUEVE",
    "DIEZ",
    "ONCE",
    "DOCE",
    "TRECE",
    "CATORCE",
    "QUINCE",
    "DIECISÉIS",
    "DIECISIETE",
    "DIECIOCHO",
    "DIECINUEVE",
    "VEINTE",
    "VEINTIUNO",
    "VEINTIDÓS",
    "VEINTITRÉS",
    "VEINTICUATRO",
    "VEINTICINCO",
    "VEINTISÉIS",
    "VEINTISIETE",
    "VEINTIOCHO",
    "VEINTINUEVE",
)
DECENAS = ("", "", "", "TREINTA", "CUARENTA", "CINCUENTA", "SESENTA", "SETENTA", "OCHENTA", "NOVENTA")
CENTENAS = (
    "",
    "CIENTO",
    "DOSCIENTOS",
    "TRESCIENTOS",
    "CUATROCIENTOS",
    "QUINIENTOS",
    "SEISCIENTOS",
    "SETECIENTOS",
    "OCHOCIENTOS",
    "NOVECIENTOS",
)

ESTILOS_FECHA = ("corta", "barras", "guiones", "larga", "iso")
ESTILOS_MONTO = ("dolar", "usd", "simple", "coma")


def fecha(valor: date, estilo: str) -> str:
    match estilo:
        case "corta":
            return f"{valor.day:02d} {MESES[valor.month - 1][:3]} {valor.year}"
        case "barras":
            return valor.strftime("%d/%m/%Y")
        case "guiones":
            return valor.strftime("%d-%m-%Y")
        case "larga":
            return f"{valor.day} de {MESES[valor.month - 1].lower()} de {valor.year}"
        case _:
            return valor.isoformat()


def periodo(anio: int, mes: int, estilo: str) -> str:
    match estilo:
        case "larga" | "corta":
            return f"{MESES[mes - 1]} {anio}"
        case "barras" | "guiones":
            return f"{mes:02d}/{anio}"
        case _:
            return f"{anio}-{mes:02d}"


def monto(valor: str, estilo: str) -> str:
    entero, decimales = valor.split(".")
    miles = f"{int(entero):,}"
    match estilo:
        case "dolar":
            return f"$ {miles}.{decimales}"
        case "usd":
            return f"USD {miles}.{decimales}"
        case "coma":
            return f"$ {miles.replace(',', '.')},{decimales}"
        case _:
            return f"{entero}.{decimales}"


def en_letras(valor: str) -> str:
    """Monto en letras al estilo de los contratos: CUATROCIENTOS CINCUENTA 00/100 DÓLARES."""
    entero, decimales = valor.split(".")
    return f"{_numero(int(entero))} {decimales}/100 DÓLARES DE LOS ESTADOS UNIDOS DE AMÉRICA"


def _numero(n: int) -> str:
    if n == 0:
        return "CERO"
    if n >= 1000:
        miles, resto = divmod(n, 1000)
        prefijo = "MIL" if miles == 1 else f"{_numero(miles)} MIL"
        return f"{prefijo} {_numero(resto)}".strip() if resto else prefijo
    if n == 100:
        return "CIEN"
    centena, resto = divmod(n, 100)
    partes = [CENTENAS[centena]] if centena else []
    if resto < 30:
        partes.append(UNIDADES[resto])
    else:
        decena, unidad = divmod(resto, 10)
        partes.append(DECENAS[decena] + (f" Y {UNIDADES[unidad]}" if unidad else ""))
    return " ".join(p for p in partes if p)


def elegir(rng: random.Random, opciones: tuple[str, ...]) -> str:
    return rng.choice(opciones)
