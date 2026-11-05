"""Campos que se extraen de cada tipo de documento y cómo se validan.

La descripción de cada campo también se usa como instrucción para el extractor, de modo que el esquema
de salida estructurada y las reglas de validación nunca se separan.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum

from idp.domain.modelos import TipoDocumento


class TipoCampo(StrEnum):
    TEXTO = "TEXTO"
    NOMBRE = "NOMBRE"
    CEDULA = "CEDULA"
    RUC = "RUC"
    FECHA = "FECHA"
    PERIODO = "PERIODO"
    MONTO = "MONTO"


@dataclass(frozen=True)
class EspecificacionCampo:
    nombre: str
    tipo: TipoCampo
    descripcion: str
    requerido: bool = True


_C = EspecificacionCampo

# La cédula se imprime como `NNNNNNNNN-N`: el último dígito, tras el guion, es el verificador. Con «sin
# guiones» a secas, un modelo local pequeño descartaba ese dígito y la cédula fallaba el módulo 10.
_CEDULA = (
    "Los 10 dígitos completos, sin guion ni espacios: une el dígito verificador que va después del guion "
    "(por ejemplo, 171003406-5 se devuelve como 1710034065)."
)

ESPECIFICACIONES: dict[TipoDocumento, tuple[EspecificacionCampo, ...]] = {
    TipoDocumento.CEDULA: (
        _C("cedula", TipoCampo.CEDULA, f"Número de cédula de identidad. {_CEDULA}"),
        _C("nombreCompleto", TipoCampo.NOMBRE, "Apellidos y nombres tal como aparecen impresos."),
        _C("fechaNacimiento", TipoCampo.FECHA, "Fecha de nacimiento en formato AAAA-MM-DD."),
        _C("fechaExpiracion", TipoCampo.FECHA, "Fecha de expiración o caducidad en formato AAAA-MM-DD."),
    ),
    TipoDocumento.CONTRATO_ARRIENDO: (
        _C("nombreArrendador", TipoCampo.NOMBRE, "Nombre completo del arrendador."),
        _C("cedulaArrendador", TipoCampo.CEDULA, f"Cédula del arrendador. {_CEDULA}"),
        _C("nombreArrendatario", TipoCampo.NOMBRE, "Nombre completo del arrendatario."),
        _C("cedulaArrendatario", TipoCampo.CEDULA, f"Cédula del arrendatario. {_CEDULA}"),
        _C("canonMensual", TipoCampo.MONTO, "Canon de arrendamiento mensual en USD, con punto decimal."),
        _C("fechaInicio", TipoCampo.FECHA, "Fecha de inicio del contrato, AAAA-MM-DD."),
        _C("fechaFin", TipoCampo.FECHA, "Fecha de terminación del contrato, AAAA-MM-DD."),
        _C("direccionInmueble", TipoCampo.TEXTO, "Dirección del inmueble arrendado."),
    ),
    TipoDocumento.ROL_DE_PAGOS: (
        _C("nombreCompleto", TipoCampo.NOMBRE, "Nombre completo del empleado."),
        _C("cedula", TipoCampo.CEDULA, f"Cédula del empleado. {_CEDULA}"),
        _C("empleador", TipoCampo.TEXTO, "Razón social del empleador."),
        _C("rucEmpleador", TipoCampo.RUC, "RUC del empleador, 13 dígitos.", requerido=False),
        _C("periodo", TipoCampo.PERIODO, "Mes al que corresponde el rol, formato AAAA-MM."),
        _C("ingresoNeto", TipoCampo.MONTO, "Líquido a recibir en USD, con punto decimal."),
    ),
    TipoDocumento.CERTIFICADO_PROPIEDAD: (
        _C("nombrePropietario", TipoCampo.NOMBRE, "Nombre completo del propietario."),
        _C("cedulaPropietario", TipoCampo.CEDULA, f"Cédula del propietario. {_CEDULA}"),
        _C("claveCatastral", TipoCampo.TEXTO, "Clave catastral o número de predio."),
        _C("direccionInmueble", TipoCampo.TEXTO, "Ubicación del inmueble."),
        _C("fechaEmision", TipoCampo.FECHA, "Fecha de emisión del certificado, AAAA-MM-DD."),
    ),
    TipoDocumento.PLANILLA_SERVICIOS: (
        _C("nombreTitular", TipoCampo.NOMBRE, "Nombre del titular del servicio."),
        _C("direccionInmueble", TipoCampo.TEXTO, "Dirección del suministro."),
        _C("fechaEmision", TipoCampo.FECHA, "Fecha de emisión de la planilla, AAAA-MM-DD."),
        _C("totalPagar", TipoCampo.MONTO, "Total a pagar en USD, con punto decimal."),
    ),
}

CAMPO_IDENTIDAD: dict[TipoDocumento, tuple[str, str] | None] = {
    TipoDocumento.CEDULA: ("nombreCompleto", "cedula"),
    TipoDocumento.ROL_DE_PAGOS: ("nombreCompleto", "cedula"),
    TipoDocumento.CERTIFICADO_PROPIEDAD: ("nombrePropietario", "cedulaPropietario"),
    TipoDocumento.PLANILLA_SERVICIOS: ("nombreTitular", ""),
    # El contrato involucra a dos partes; la coherencia se verifica entre documentos en la API.
    TipoDocumento.CONTRATO_ARRIENDO: None,
}
"""Campos (nombre, identificación) que deben coincidir con los datos declarados de la parte."""


def especificaciones(tipo: TipoDocumento) -> tuple[EspecificacionCampo, ...]:
    return ESPECIFICACIONES[tipo]
