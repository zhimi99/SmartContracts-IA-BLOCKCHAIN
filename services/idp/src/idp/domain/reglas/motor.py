"""Reglas deterministas aplicadas a lo que extrajo el modelo. Cada hallazgo explica un campo."""

from __future__ import annotations

import re
from datetime import date

from idp.domain.campos import CAMPO_IDENTIDAD, EspecificacionCampo, TipoCampo, especificaciones
from idp.domain.modelos import (
    CampoExtraido,
    ContextoValidacion,
    DocumentoExtraido,
    Hallazgo,
    Severidad,
    TipoDocumento,
)
from idp.domain.politica import PoliticaValidacion
from idp.domain.reglas.identificacion import cedula_valida, ruc_valido
from idp.domain.reglas.texto import proporcion_tokens_presentes, similitud_nombres, solo_digitos

_PERIODO = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")
_MONTO = re.compile(r"^\d+(\.\d{1,2})?$")
_OCR_CONFIABLE = 0.5


def evaluar(
    documento: DocumentoExtraido, contexto: ContextoValidacion, politica: PoliticaValidacion
) -> list[Hallazgo]:
    hallazgos: list[Hallazgo] = []
    for spec in especificaciones(documento.tipo):
        campo = documento.campos.get(spec.nombre)
        if campo is None or not campo.presente:
            if spec.requerido:
                hallazgos.append(
                    Hallazgo(spec.nombre, Severidad.ADVERTENCIA, "Campo obligatorio no encontrado o ilegible")
                )
            continue
        hallazgos.extend(_confianza(campo, politica))
        hallazgos.extend(_formato(spec, campo, politica))
    hallazgos.extend(_vigencia(documento, contexto.fecha_referencia, politica))
    hallazgos.extend(_coherencia(documento, contexto, politica))
    hallazgos.extend(_anclaje_ocr(documento, contexto, politica))
    hallazgos.extend(_forense(contexto, politica))
    return hallazgos


def _confianza(campo: CampoExtraido, politica: PoliticaValidacion) -> list[Hallazgo]:
    hallazgos = []
    if campo.discrepancia:
        hallazgos.append(
            Hallazgo(campo.nombre, Severidad.ADVERTENCIA, "Los extractores no coinciden", campo.confianza)
        )
    if campo.confianza < politica.umbral_confianza_campo:
        hallazgos.append(
            Hallazgo(campo.nombre, Severidad.ADVERTENCIA, "Baja confianza de extracción", campo.confianza)
        )
    return hallazgos


def _formato(spec: EspecificacionCampo, campo: CampoExtraido, politica: PoliticaValidacion) -> list[Hallazgo]:
    valor = (campo.valor or "").strip()
    match spec.tipo:
        case TipoCampo.CEDULA if not cedula_valida(valor):
            mensaje = "Cédula con formato o dígito verificador inválido"
        case TipoCampo.RUC if not ruc_valido(valor):
            return [
                Hallazgo(spec.nombre, Severidad.ADVERTENCIA, "RUC no cumple el módulo 11", campo.confianza)
            ]
        case TipoCampo.FECHA if _parse_fecha(valor) is None:
            mensaje = "Fecha con formato inválido"
        case TipoCampo.PERIODO if not _PERIODO.match(valor):
            mensaje = "Periodo con formato inválido (AAAA-MM)"
        case TipoCampo.MONTO if not _MONTO.match(valor) or float(valor) <= 0:
            mensaje = "Monto inválido"
        case _:
            return []
    # Un valor mal formado con baja confianza puede ser una mala lectura: va a revisión, no a rechazo.
    severidad = Severidad.ERROR if campo.confianza >= politica.umbral_error_certero else Severidad.ADVERTENCIA
    return [Hallazgo(spec.nombre, severidad, mensaje, campo.confianza)]


def _vigencia(documento: DocumentoExtraido, hoy: date, politica: PoliticaValidacion) -> list[Hallazgo]:
    def fecha(nombre: str) -> date | None:
        return _parse_fecha(documento.valor(nombre) or "")

    hallazgos: list[Hallazgo] = []
    match documento.tipo:
        case TipoDocumento.CEDULA:
            expiracion, nacimiento = fecha("fechaExpiracion"), fecha("fechaNacimiento")
            if expiracion and expiracion < hoy:
                hallazgos.append(Hallazgo("fechaExpiracion", Severidad.ERROR, "Cédula caducada"))
            if nacimiento and (nacimiento > hoy or _edad(nacimiento, hoy) < politica.edad_minima):
                hallazgos.append(
                    Hallazgo("fechaNacimiento", Severidad.ERROR, f"Menor de {politica.edad_minima} años")
                )
        case TipoDocumento.CONTRATO_ARRIENDO:
            inicio, fin = fecha("fechaInicio"), fecha("fechaFin")
            if inicio and fin and fin <= inicio:
                hallazgos.append(
                    Hallazgo("fechaFin", Severidad.ERROR, "La fecha de fin no es posterior al inicio")
                )
        case TipoDocumento.PLANILLA_SERVICIOS:
            hallazgos.extend(_antiguedad(fecha("fechaEmision"), hoy, politica.dias_vigencia_planilla))
        case TipoDocumento.CERTIFICADO_PROPIEDAD:
            hallazgos.extend(_antiguedad(fecha("fechaEmision"), hoy, politica.dias_vigencia_certificado))
        case TipoDocumento.ROL_DE_PAGOS:
            periodo = documento.valor("periodo") or ""
            if _PERIODO.match(periodo):
                anio, mes = map(int, periodo.split("-"))
                meses = (hoy.year - anio) * 12 + hoy.month - mes
                if meses > politica.meses_vigencia_rol or meses < 0:
                    hallazgos.append(
                        Hallazgo(
                            "periodo",
                            Severidad.ADVERTENCIA,
                            f"Rol de pagos fuera de los últimos {politica.meses_vigencia_rol} meses",
                        )
                    )
    return hallazgos


def _antiguedad(emision: date | None, hoy: date, dias: int) -> list[Hallazgo]:
    if emision is None:
        return []
    if emision > hoy:
        return [Hallazgo("fechaEmision", Severidad.ADVERTENCIA, "Fecha de emisión en el futuro")]
    if (hoy - emision).days > dias:
        return [
            Hallazgo("fechaEmision", Severidad.ADVERTENCIA, f"Documento con más de {dias} días de emitido")
        ]
    return []


def _coherencia(
    documento: DocumentoExtraido, contexto: ContextoValidacion, politica: PoliticaValidacion
) -> list[Hallazgo]:
    campos = CAMPO_IDENTIDAD[documento.tipo]
    if campos is None:
        return []
    campo_nombre, campo_id = campos
    declarado = contexto.declarado
    hallazgos: list[Hallazgo] = []

    extraida = documento.valor(campo_id) if campo_id else None
    if (
        declarado.identificacion
        and extraida
        and solo_digitos(extraida) != solo_digitos(declarado.identificacion)
    ):
        hallazgos.append(
            Hallazgo(campo_id, Severidad.ERROR, "La identificación no coincide con la declarada")
        )

    nombre = documento.valor(campo_nombre)
    if declarado.nombre_completo and nombre:
        similitud = similitud_nombres(nombre, declarado.nombre_completo)
        if similitud < politica.similitud_nombre_minima:
            hallazgos.append(
                Hallazgo(campo_nombre, Severidad.ERROR, "El nombre no coincide con el declarado", similitud)
            )
        elif similitud < politica.similitud_nombre_ok:
            hallazgos.append(
                Hallazgo(campo_nombre, Severidad.ADVERTENCIA, "El nombre difiere del declarado", similitud)
            )
    return hallazgos


def _anclaje_ocr(
    documento: DocumentoExtraido, contexto: ContextoValidacion, politica: PoliticaValidacion
) -> list[Hallazgo]:
    """Cada valor del modelo debe aparecer en el texto que leyó el OCR; si no, puede ser una alucinación."""
    ocr = contexto.texto_ocr
    if ocr is None or not ocr.texto.strip() or ocr.confianza < _OCR_CONFIABLE:
        return []
    digitos_ocr = solo_digitos(ocr.texto)
    hallazgos: list[Hallazgo] = []
    for spec in especificaciones(documento.tipo):
        valor = documento.valor(spec.nombre)
        if valor is None:
            continue
        match spec.tipo:
            case TipoCampo.CEDULA | TipoCampo.RUC:
                anclado = solo_digitos(valor) in digitos_ocr
            case TipoCampo.MONTO:
                anclado = solo_digitos(valor.split(".")[0]) in digitos_ocr
            case TipoCampo.NOMBRE | TipoCampo.TEXTO:
                anclado = proporcion_tokens_presentes(valor, ocr.texto) >= politica.anclaje_ocr_minimo
            case _:
                continue
        if not anclado:
            hallazgos.append(
                Hallazgo(
                    spec.nombre, Severidad.ADVERTENCIA, "Valor no encontrado en el texto OCR del documento"
                )
            )
    return hallazgos


def _forense(contexto: ContextoValidacion, politica: PoliticaValidacion) -> list[Hallazgo]:
    """Indicios de edición del archivo: van a revisión humana, porque el forense tiene falsos positivos."""
    if contexto.forense is None or not politica.incluye_forense:
        return []
    return [
        Hallazgo(
            "documento",
            Severidad.ADVERTENCIA,
            f"Posible manipulación del archivo ({indicio.tecnica}): {indicio.detalle}",
            indicio.puntuacion,
        )
        for indicio in contexto.forense.indicios
        if indicio.puntuacion >= politica.umbral_forense
    ]


def _parse_fecha(valor: str) -> date | None:
    try:
        return date.fromisoformat(valor) if re.fullmatch(r"\d{4}-\d{2}-\d{2}", valor) else None
    except ValueError:
        return None


def _edad(nacimiento: date, hoy: date) -> int:
    return hoy.year - nacimiento.year - ((hoy.month, hoy.day) < (nacimiento.month, nacimiento.day))
