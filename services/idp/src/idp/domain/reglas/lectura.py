"""Lectura de valores tal como se imprimen en los documentos ecuatorianos (fechas, periodos y montos).

El extractor devuelve valores normalizados (`AAAA-MM-DD`, `AAAA-MM`, `1250.50`); el NER devuelve el texto
impreso (`3 de marzo de 2026`, `MAR 2026`, `$ 1.250,50`). Estas funciones permiten compararlos.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from datetime import date
from decimal import Decimal, InvalidOperation

from idp.domain.campos import TipoCampo
from idp.domain.reglas.texto import normalizar, proporcion_tokens_presentes, solo_digitos

MESES = {
    nombre: numero
    for numero, completo in enumerate(
        (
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
        ),
        start=1,
    )
    for nombre in (completo, completo[:3], *(("SETIEMBRE", "SET") if numero == 9 else ()))
}
_NUMERICA = re.compile(r"(\d{1,4})\D(\d{1,2})\D(\d{1,4})")
_CON_MES = re.compile(r"(\d{1,2}) (?:DE |DEL )?([A-Z]{3,10})\.? (?:DE |DEL )?(\d{4})")
_PERIODO_MES = re.compile(r"([A-Z]{3,10})\.? (?:DE |DEL )?(\d{4})")
_PERIODO_NUM = re.compile(r"(\d{1,4})\D(\d{1,4})")


def _fecha(anio: int, mes: int, dia: int) -> date | None:
    try:
        return date(anio, mes, dia)
    except ValueError:
        return None


def fecha_impresa(texto: str) -> date | None:
    """`2026-03-03`, `03/03/2026`, `03-03-2026`, `3 de marzo de 2026`, `03 MAR 2026`."""
    t = normalizar(texto)
    if m := _CON_MES.search(t):
        mes = MESES.get(m.group(2))
        return _fecha(int(m.group(3)), mes, int(m.group(1))) if mes else None
    if m := _NUMERICA.search(texto):
        a, b, c = (int(g) for g in m.groups())
        return _fecha(a, b, c) if len(m.group(1)) == 4 else _fecha(c, b, a)
    return None


def periodo_impreso(texto: str) -> tuple[int, int] | None:
    """`2026-03`, `03/2026`, `MARZO 2026`, `MAR 2026`."""
    t = normalizar(texto)
    if (m := _PERIODO_MES.search(t)) and (mes := MESES.get(m.group(1))):
        return int(m.group(2)), mes
    if m := _PERIODO_NUM.search(texto):
        a, b = m.groups()
        anio, mes = (int(a), int(b)) if len(a) == 4 else (int(b), int(a))
        return (anio, mes) if 1 <= mes <= 12 else None
    return None


def monto_impreso(texto: str) -> Decimal | None:
    """`$ 1,250.50`, `USD 1.250,50`, `1250.50`, `$ 725`: el último separador seguido de 2 dígitos es el
    decimal y los demás son de miles."""
    cifras = re.sub(r"[^\d.,]", "", texto).strip(".,")
    if not cifras:
        return None
    if re.search(r"[.,]\d{2}$", cifras):
        entero, decimales = cifras[:-3], cifras[-2:]
    else:
        entero, decimales = cifras, "00"
    try:
        return Decimal(f"{solo_digitos(entero) or '0'}.{decimales}")
    except InvalidOperation:
        return None


def coincide(tipo: TipoCampo, valor: str, impreso: str, minimo_tokens: float = 0.8) -> bool:
    """¿El texto impreso es el mismo valor que el normalizado, según el tipo de campo?"""
    match tipo:
        case TipoCampo.CEDULA | TipoCampo.RUC:
            return solo_digitos(valor) == solo_digitos(impreso)
        case TipoCampo.FECHA:
            fecha = fecha_impresa(impreso)
            return fecha is not None and fecha.isoformat() == valor
        case TipoCampo.PERIODO:
            periodo = periodo_impreso(impreso)
            return periodo is not None and f"{periodo[0]:04d}-{periodo[1]:02d}" == valor
        case TipoCampo.MONTO:
            monto = monto_impreso(impreso)
            try:
                return monto is not None and monto == Decimal(valor)
            except InvalidOperation:
                return False
        case _:
            # En los dos sentidos: el NER puede leer el nombre completo o solo una parte de él.
            return max(
                proporcion_tokens_presentes(valor, impreso), proporcion_tokens_presentes(impreso, valor)
            ) >= (minimo_tokens)


def lectura_completa(tipo: TipoCampo, impreso: str) -> bool:
    """¿El texto es un valor entero del tipo? Un trozo (`2026-09-`, `8061750`, un nombre de una palabra) no
    prueba que el documento diga otra cosa."""
    match tipo:
        case TipoCampo.CEDULA:
            return len(solo_digitos(impreso)) == 10
        case TipoCampo.RUC:
            return len(solo_digitos(impreso)) == 13
        case TipoCampo.FECHA:
            return fecha_impresa(impreso) is not None
        case TipoCampo.PERIODO:
            return periodo_impreso(impreso) is not None
        case TipoCampo.MONTO:
            return bool(solo_digitos(impreso)) and monto_impreso(impreso) is not None
        case _:
            return sum(len(t) > 1 and t.isalpha() for t in normalizar(impreso).split()) >= 2


def coincide_alguna(tipo: TipoCampo, valor: str, lecturas: Sequence[str], minimo_tokens: float = 0.8) -> bool:
    """¿Alguna lectura del NER es el valor? Un NER puede partir un valor en varios tramos (`ELENA` y `NATALY
    CEVALLOS ARIAS`, `28/` y `/2030`), así que también se prueban todas las lecturas unidas, en su orden."""
    candidatas = [*lecturas, " ".join(lecturas), "".join(lecturas)] if len(lecturas) > 1 else list(lecturas)
    return any(coincide(tipo, valor, lectura, minimo_tokens) for lectura in candidatas)


def contradice(tipo: TipoCampo, valor: str, lecturas: Sequence[str], minimo_tokens: float = 0.8) -> bool:
    """El NER contradice el valor si ninguna lectura coincide y al menos una es un valor completo del tipo."""
    if not lecturas or coincide_alguna(tipo, valor, lecturas, minimo_tokens):
        return False
    return any(lectura_completa(tipo, lectura) for lectura in lecturas)
