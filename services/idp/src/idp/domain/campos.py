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

ESPECIFICACIONES: dict[TipoDocumento, tuple[EspecificacionCampo, ...]] = {
    TipoDocumento.CEDULA: (
        _C("cedula", TipoCampo.CEDULA, "Número de cédula de identidad, 10 dígitos sin guiones."),
        _C("nombreCompleto", TipoCampo.NOMBRE, "Apellidos y nombres tal como aparecen impresos."),
        _C("fechaNacimiento", TipoCampo.FECHA, "Fecha de nacimiento en formato AAAA-MM-DD."),
        _C("fechaExpiracion", TipoCampo.FECHA, "Fecha de expiración o caducidad en formato AAAA-MM-DD."),
    ),
    TipoDocumento.CONTRATO_ARRIENDO: (
        _C("nombreArrendador", TipoCampo.NOMBRE, "Nombre completo del arrendador."),
        _C("cedulaArrendador", TipoCampo.CEDULA, "Cédula del arrendador, 10 dígitos."),
        _C("nombreArrendatario", TipoCampo.NOMBRE, "Nombre completo del arrendatario."),
        _C("cedulaArrendatario", TipoCampo.CEDULA, "Cédula del arrendatario, 10 dígitos."),
        _C("canonMensual", TipoCampo.MONTO, "Canon de arrendamiento mensual en USD, con punto decimal."),
        _C("fechaInicio", TipoCampo.FECHA, "Fecha de inicio del contrato, AAAA-MM-DD."),
        _C("fechaFin", TipoCampo.FECHA, "Fecha de terminación del contrato, AAAA-MM-DD."),
        _C("direccionInmueble", TipoCampo.TEXTO, "Dirección del inmueble arrendado."),
    ),
    TipoDocumento.ROL_DE_PAGOS: (
        _C("nombreCompleto", TipoCampo.NOMBRE, "Nombre completo del empleado."),
        _C("cedula", TipoCampo.CEDULA, "Cédula del empleado, 10 dígitos."),
        _C("empleador", TipoCampo.TEXTO, "Razón social del empleador."),
        _C("rucEmpleador", TipoCampo.RUC, "RUC del empleador, 13 dígitos.", requerido=False),
        _C("periodo", TipoCampo.PERIODO, "Mes al que corresponde el rol, formato AAAA-MM."),
        _C("ingresoNeto", TipoCampo.MONTO, "Líquido a recibir en USD, con punto decimal."),
    ),
    TipoDocumento.CERTIFICADO_PROPIEDAD: (
        _C("nombrePropietario", TipoCampo.NOMBRE, "Nombre completo del propietario."),
        _C("cedulaPropietario", TipoCampo.CEDULA, "Cédula del propietario, 10 dígitos."),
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
