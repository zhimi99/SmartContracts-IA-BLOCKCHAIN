"""Datos y plantillas de los cinco tipos de documento del MVP.

`generar_datos` produce los valores normalizados (lo que va al CSV de etiquetas) y `renderizar` los
imprime con un formato elegido al azar. Así un fraude semántico solo cambia datos antes de imprimir, y un
fraude visual edita la imagen después.

Todas las plantillas llevan la leyenda «DOCUMENTO SINTÉTICO SIN VALIDEZ LEGAL» y ningún emblema ni
elemento de seguridad oficial: sirven para entrenar y evaluar, no imitan un documento real.
"""

from __future__ import annotations

import random
from dataclasses import dataclass, field
from datetime import date, timedelta

from idp.domain.modelos import TipoDocumento

from idp_ml.sintetico import formatos
from idp_ml.sintetico.identidades import (
    CIUDADES_EMISION,
    Persona,
    generar_empresa,
    generar_inmueble,
    generar_persona,
    monto,
)
from idp_ml.sintetico.lienzo import GRIS, NEGRO, Caja, Lienzo

LEYENDA = "DOCUMENTO SINTÉTICO SIN VALIDEZ LEGAL · CORPUS BEMANI"
ANCHO_A4, ALTO_A4 = 1240, 1754


@dataclass
class DatosDocumento:
    tipo: TipoDocumento
    campos: dict[str, str]
    """Valores normalizados que imprime el documento (etiquetas del corpus)."""
    titular: Persona
    """Parte que presenta el documento: de ella salen los datos declarados."""
    auxiliares: dict[str, str] = field(default_factory=dict)
    """Valores impresos que no son campos del motor (por ejemplo, el total de ingresos de un rol)."""


@dataclass
class DocumentoRenderizado:
    datos: DatosDocumento
    lienzo: Lienzo
    estilo_fecha: str
    estilo_monto: str
    foto: Caja | None = None


def generar_datos(tipo: TipoDocumento, rng: random.Random, referencia: date) -> DatosDocumento:
    return _GENERADORES[tipo](rng, referencia)


def renderizar(datos: DatosDocumento, rng: random.Random) -> DocumentoRenderizado:
    doc = DocumentoRenderizado(
        datos,
        Lienzo(1, 1),
        formatos.elegir(rng, formatos.ESTILOS_FECHA),
        formatos.elegir(rng, formatos.ESTILOS_MONTO),
    )
    _PLANTILLAS[datos.tipo](doc, rng)
    return doc


def imprimir(doc: DocumentoRenderizado, campo: str, valor: str) -> str:
    """Forma impresa de un valor normalizado según el estilo del documento."""
    if campo.startswith(("fecha", "_fecha")):
        return formatos.fecha(date.fromisoformat(valor), doc.estilo_fecha)
    if campo == "periodo":
        anio, mes = map(int, valor.split("-"))
        return formatos.periodo(anio, mes, doc.estilo_fecha)
    if campo in {"canonMensual", "ingresoNeto", "totalPagar", "_totalIngresos", "_saldoAnterior"}:
        return formatos.monto(valor, doc.estilo_monto)
    if campo.startswith("cedula") and doc.datos.tipo is TipoDocumento.CEDULA:
        return f"{valor[:9]}-{valor[9:]}" if len(valor) == 10 else valor
    return valor


# --- Datos -----------------------------------------------------------------------------------------


def _datos_cedula(rng: random.Random, ref: date) -> DatosDocumento:
    persona = generar_persona(rng, ref)
    emision = ref - timedelta(days=rng.randint(30, 9 * 365))
    expiracion = date(emision.year + 10, emision.month, min(emision.day, 28))
    return DatosDocumento(
        TipoDocumento.CEDULA,
        {
            "cedula": persona.cedula,
            "nombreCompleto": persona.nombre_completo,
            "fechaNacimiento": persona.fecha_nacimiento.isoformat(),
            "fechaExpiracion": expiracion.isoformat(),
        },
        persona,
        {"_lugar": rng.choice(CIUDADES_EMISION), "_fechaEmision": emision.isoformat()},
    )


def _datos_contrato(rng: random.Random, ref: date) -> DatosDocumento:
    arrendador, arrendatario = generar_persona(rng, ref, (35, 75)), generar_persona(rng, ref)
    inicio = (ref + timedelta(days=rng.randint(-60, 45))).replace(day=1)
    meses = rng.choice((6, 12, 12, 12, 24))
    fin = _sumar_meses(inicio, meses) - timedelta(days=1)
    return DatosDocumento(
        TipoDocumento.CONTRATO_ARRIENDO,
        {
            "nombreArrendador": arrendador.nombre_natural,
            "cedulaArrendador": arrendador.cedula,
            "nombreArrendatario": arrendatario.nombre_natural,
            "cedulaArrendatario": arrendatario.cedula,
            "canonMensual": monto(rng, 220, 950, 5),
            "fechaInicio": inicio.isoformat(),
            "fechaFin": fin.isoformat(),
            "direccionInmueble": generar_inmueble(rng).direccion,
        },
        arrendatario,
        {"_fechaFirma": (inicio - timedelta(days=rng.randint(1, 20))).isoformat(), "_meses": str(meses)},
    )


def _datos_rol(rng: random.Random, ref: date) -> DatosDocumento:
    empleado, empresa = generar_persona(rng, ref, (20, 64)), generar_empresa(rng)
    mes = _sumar_meses(ref.replace(day=1), -rng.randint(0, 2))
    sueldo = round(float(monto(rng, 482, 2800, 10)) * 100)
    extras = rng.choice((0, 0, rng.randint(2000, 25000)))
    bono = rng.choice((0, rng.randint(1000, 15000)))
    aporte = round((sueldo + extras) * 0.0945)
    prestamo = rng.choice((0, 0, rng.randint(2000, 30000)))
    ingresos = sueldo + extras + bono
    neto = ingresos - aporte - prestamo
    return DatosDocumento(
        TipoDocumento.ROL_DE_PAGOS,
        {
            "nombreCompleto": empleado.nombre_completo,
            "cedula": empleado.cedula,
            "empleador": empresa.razon_social,
            "rucEmpleador": empresa.ruc,
            "periodo": f"{mes.year}-{mes.month:02d}",
            "ingresoNeto": f"{neto / 100:.2f}",
        },
        empleado,
        {
            "_sueldo": f"{sueldo / 100:.2f}",
            "_extras": f"{extras / 100:.2f}",
            "_bono": f"{bono / 100:.2f}",
            "_aporte": f"{aporte / 100:.2f}",
            "_prestamo": f"{prestamo / 100:.2f}",
            "_totalIngresos": f"{ingresos / 100:.2f}",
            "_totalDescuentos": f"{(aporte + prestamo) / 100:.2f}",
            "_cargo": rng.choice(("ANALISTA", "ASISTENTE", "OPERADOR", "SUPERVISOR", "VENDEDOR", "TÉCNICO")),
        },
    )


def _datos_certificado(rng: random.Random, ref: date) -> DatosDocumento:
    propietario, inmueble = generar_persona(rng, ref, (30, 80)), generar_inmueble(rng)
    return DatosDocumento(
        TipoDocumento.CERTIFICADO_PROPIEDAD,
        {
            "nombrePropietario": propietario.nombre_completo,
            "cedulaPropietario": propietario.cedula,
            "claveCatastral": inmueble.clave_catastral,
            "direccionInmueble": inmueble.direccion,
            "fechaEmision": (ref - timedelta(days=rng.randint(1, 80))).isoformat(),
        },
        propietario,
        {
            "_fechaInscripcion": (ref - timedelta(days=rng.randint(400, 6000))).isoformat(),
            "_numero": f"{rng.randint(2026, 2027)}-{rng.randint(1000, 99999)}",
        },
    )


def _datos_planilla(rng: random.Random, ref: date) -> DatosDocumento:
    titular, inmueble = generar_persona(rng, ref), generar_inmueble(rng)
    rubros = [rng.randint(800, 9000), 141, rng.randint(150, 900), rng.randint(200, 1500)]
    total = sum(rubros)
    return DatosDocumento(
        TipoDocumento.PLANILLA_SERVICIOS,
        {
            "nombreTitular": titular.nombre_natural if rng.random() < 0.5 else titular.nombre_completo,
            "direccionInmueble": inmueble.direccion,
            "fechaEmision": (ref - timedelta(days=rng.randint(1, 60))).isoformat(),
            "totalPagar": f"{total / 100:.2f}",
        },
        titular,
        {
            "_rubros": ",".join(f"{r / 100:.2f}" for r in rubros),
            "_saldoAnterior": f"{rng.randint(900, 9000) / 100:.2f}",
            "_consumo": str(rng.randint(60, 420)),
            "_cuenta": str(rng.randint(10_000_000, 99_999_999)),
            "_emisor": rng.choice(("ELECTRICA", "AGUA")),
        },
    )


def _sumar_meses(fecha: date, meses: int) -> date:
    total = fecha.year * 12 + fecha.month - 1 + meses
    return date(total // 12, total % 12 + 1, min(fecha.day, 28))


_GENERADORES = {
    TipoDocumento.CEDULA: _datos_cedula,
    TipoDocumento.CONTRATO_ARRIENDO: _datos_contrato,
    TipoDocumento.ROL_DE_PAGOS: _datos_rol,
    TipoDocumento.CERTIFICADO_PROPIEDAD: _datos_certificado,
    TipoDocumento.PLANILLA_SERVICIOS: _datos_planilla,
}

# --- Plantillas ------------------------------------------------------------------------------------


def _campo(doc: DocumentoRenderizado, nombre: str) -> str:
    valores = {**doc.datos.campos, **doc.datos.auxiliares}
    return imprimir(doc, nombre, valores[nombre])


def _leyenda(lz: Lienzo, y: int) -> None:
    lz.texto(40, y, LEYENDA, "sans", 15, color=GRIS)


def _plantilla_cedula(doc: DocumentoRenderizado, rng: random.Random) -> None:
    tinte = (rng.randint(228, 242), rng.randint(234, 246), rng.randint(240, 252))
    lz = doc.lienzo = Lienzo(1012, 638, tinte)
    lz.rectangulo(
        Caja(0, 0, 1012, 96), None, (rng.randint(30, 60), rng.randint(70, 110), rng.randint(120, 160))
    )
    lz.texto(40, 18, "REPÚBLICA DEL ECUADOR", "sans-negrita", 30, color=(255, 255, 255))
    lz.texto(40, 58, "CÉDULA DE IDENTIDAD · ESPÉCIMEN", "sans", 20, color=(230, 235, 245))
    doc.foto = Caja(40, 130, 290, 450)
    dibujar_foto(lz, doc.foto, rng.randint(80, 160))
    x, familia = 320, rng.choice(("sans", "condensada"))
    lz.texto(x, 122, "APELLIDOS Y NOMBRES", "sans", 15, color=GRIS)
    lz.texto(x, 142, _campo(doc, "nombreCompleto"), "sans-negrita", 25, "nombreCompleto")
    lz.texto(x, 200, "N.º DE CÉDULA", "sans", 15, color=GRIS)
    lz.texto(x, 220, _campo(doc, "cedula"), "mono", 30, "cedula")
    lz.texto(x, 280, "FECHA DE NACIMIENTO", "sans", 15, color=GRIS)
    lz.texto(x, 300, _campo(doc, "fechaNacimiento"), familia, 24, "fechaNacimiento")
    lz.texto(x + 330, 280, "SEXO", "sans", 15, color=GRIS)
    lz.texto(x + 330, 300, "MUJER" if doc.datos.titular.sexo == "F" else "HOMBRE", familia, 24)
    lz.texto(x, 355, "LUGAR DE EMISIÓN", "sans", 15, color=GRIS)
    lz.texto(x, 375, doc.datos.auxiliares["_lugar"], familia, 24)
    lz.texto(x + 330, 355, "NACIONALIDAD", "sans", 15, color=GRIS)
    lz.texto(x + 330, 375, "ECUATORIANA", familia, 24)
    lz.texto(x, 430, "FECHA DE EMISIÓN", "sans", 15, color=GRIS)
    lz.texto(x, 450, _campo(doc, "_fechaEmision"), familia, 24, "_fechaEmision")
    lz.texto(x + 330, 430, "FECHA DE EXPIRACIÓN", "sans", 15, color=GRIS)
    lz.texto(x + 330, 450, _campo(doc, "fechaExpiracion"), familia, 24, "fechaExpiracion")
    lz.linea(40, 540, 972, 540)
    lz.texto(40, 556, f"I<ECU{doc.datos.campos['cedula']}<<<<<<<<<<<<<<<", "mono", 22, color=GRIS)
    _leyenda(lz, 600)


def dibujar_foto(lz: Lienzo, caja: Caja, tono: int) -> None:
    """Silueta neutra en lugar de una foto: el corpus no contiene rostros."""
    lz.rectangulo(caja, (150, 150, 155), (tono + 60, tono + 62, tono + 68))
    cx = (caja.x0 + caja.x1) // 2
    cabeza = caja.ancho // 5
    lz.dibujo.ellipse(
        (cx - cabeza, caja.y0 + 50, cx + cabeza, caja.y0 + 50 + 2 * cabeza + 20), fill=(tono, tono, tono + 6)
    )
    lz.dibujo.pieslice(
        (caja.x0 + 25, caja.y0 + 2 * cabeza + 90, caja.x1 - 25, caja.y1 + 120),
        180,
        360,
        fill=(tono, tono, tono + 6),
    )


def _plantilla_contrato(doc: DocumentoRenderizado, rng: random.Random) -> None:
    lz = doc.lienzo = Lienzo(ANCHO_A4, ALTO_A4)
    familia, tamano = rng.choice((("serif", 22), ("sans", 21), ("serif", 21)))
    c, aux = doc.datos.campos, doc.datos.auxiliares
    lz.texto(250, 90, "CONTRATO DE ARRENDAMIENTO DE VIVIENDA", f"{familia}-negrita", 30)
    x, ancho = 110, ANCHO_A4 - 220
    firma = formatos.fecha(date.fromisoformat(aux["_fechaFirma"]), "larga")
    y = lz.parrafo(
        x,
        180,
        ancho,
        [
            (
                f"En BEMANI, cantón Portoviejo, provincia de Manabí, el {firma}, comparecen por una parte",
                None,
            ),
            (c["nombreArrendador"], "nombreArrendador"),
            (", portador de la cédula de ciudadanía N.º", None),
            (_campo(doc, "cedulaArrendador"), "cedulaArrendador"),
            (", a quien en adelante se denominará EL ARRENDADOR; y por otra parte", None),
            (c["nombreArrendatario"], "nombreArrendatario"),
            (", con cédula de ciudadanía N.º", None),
            (_campo(doc, "cedulaArrendatario"), "cedulaArrendatario"),
            (
                ", a quien se denominará EL ARRENDATARIO, quienes libre y voluntariamente convienen"
                " en celebrar el presente contrato al tenor de las siguientes cláusulas:",
                None,
            ),
        ],
        familia,
        tamano,
    )
    clausulas: list[list[tuple[str, str | None]]] = [
        [
            (
                "PRIMERA.- OBJETO: EL ARRENDADOR da en arrendamiento a EL ARRENDATARIO el inmueble"
                " ubicado en",
                None,
            ),
            (c["direccionInmueble"], "direccionInmueble"),
            (", que se destinará exclusivamente a vivienda familiar.", None),
        ],
        [
            ("SEGUNDA.- CANON: El canon mensual de arrendamiento es de", None),
            (_campo(doc, "canonMensual"), "canonMensual"),
            (f"({formatos.en_letras(c['canonMensual'])}), pagaderos dentro de los cinco primeros días", None),
            ("de cada mes mediante transferencia a la cuenta que señale EL ARRENDADOR.", None),
        ],
        [
            (
                f"TERCERA.- PLAZO: El plazo de este contrato es de {aux['_meses']} meses, contados desde el",
                None,
            ),
            (_campo(doc, "fechaInicio"), "fechaInicio"),
            ("hasta el", None),
            (_campo(doc, "fechaFin"), "fechaFin"),
            (", y podrá renovarse por acuerdo escrito de las partes.", None),
        ],
        [
            (
                f"CUARTA.- GARANTÍA: EL ARRENDATARIO entrega un depósito de garantía equivalente a "
                f"{rng.choice(('un', 'dos'))} cánones, que será devuelto al término del contrato previa"
                " verificación del estado del inmueble y del pago de los servicios básicos.",
                None,
            )
        ],
        [
            (
                "QUINTA.- OBLIGACIONES: EL ARRENDATARIO se obliga a conservar el inmueble, a no"
                " subarrendarlo y a permitir su inspección con aviso previo de cuarenta y ocho horas."
                " EL ARRENDADOR se obliga a mantener el inmueble en condiciones de habitabilidad.",
                None,
            )
        ],
        [
            (
                "SEXTA.- CONTROVERSIAS: Las partes se someten a la mediación y, de no existir acuerdo, a los"
                " jueces competentes del cantón, conforme a la Ley de Inquilinato.",
                None,
            )
        ],
    ]
    for partes in clausulas:
        y = lz.parrafo(x, y + 24, ancho, partes, familia, tamano)
    y = max(y + 150, 1450)
    for x_firma, rol in ((150, "EL ARRENDADOR"), (720, "EL ARRENDATARIO")):
        lz.linea(x_firma, y, x_firma + 370, y)
        lz.texto(x_firma + 90, y + 14, rol, familia, 20)
    _leyenda(lz, ALTO_A4 - 60)


def _plantilla_rol(doc: DocumentoRenderizado, rng: random.Random) -> None:
    lz = doc.lienzo = Lienzo(ANCHO_A4, 1150)
    aux = doc.datos.auxiliares
    familia = rng.choice(("sans", "condensada", "serif"))
    lz.texto(80, 70, _campo(doc, "empleador"), "sans-negrita", 30, "empleador")
    lz.texto(80, 116, "RUC:", familia, 22)
    lz.texto(150, 116, _campo(doc, "rucEmpleador"), familia, 22, "rucEmpleador")
    lz.texto(80, 180, "ROL DE PAGOS INDIVIDUAL", "sans-negrita", 26)
    lz.texto(720, 182, "PERIODO:", familia, 22)
    lz.texto(840, 182, _campo(doc, "periodo"), familia, 22, "periodo")
    lz.linea(80, 225, 1160, 225)
    lz.texto(80, 245, "EMPLEADO:", familia, 22)
    lz.texto(230, 245, _campo(doc, "nombreCompleto"), familia, 22, "nombreCompleto")
    lz.texto(80, 285, "C.I.:", familia, 22)
    lz.texto(230, 285, _campo(doc, "cedula"), familia, 22, "cedula")
    lz.texto(720, 285, f"CARGO: {aux['_cargo']}", familia, 22)
    lz.rectangulo(Caja(80, 340, 1160, 760))
    lz.linea(620, 340, 620, 760)
    lz.texto(100, 355, "INGRESOS", "sans-negrita", 22)
    lz.texto(640, 355, "DESCUENTOS", "sans-negrita", 22)
    filas_i = [("Sueldo", "_sueldo"), ("Horas extra", "_extras"), ("Bonificación", "_bono")]
    filas_d = [("Aporte IESS 9,45 %", "_aporte"), ("Préstamo quirografario", "_prestamo")]
    for i, (etiqueta, clave) in enumerate(filas_i):
        lz.texto(100, 410 + i * 50, etiqueta, familia, 21)
        lz.texto(430, 410 + i * 50, formatos.monto(aux[clave], doc.estilo_monto), familia, 21)
    for i, (etiqueta, clave) in enumerate(filas_d):
        lz.texto(640, 410 + i * 50, etiqueta, familia, 21)
        lz.texto(980, 410 + i * 50, formatos.monto(aux[clave], doc.estilo_monto), familia, 21)
    lz.linea(80, 680, 1160, 680)
    lz.texto(100, 700, "TOTAL INGRESOS", "sans-negrita", 21)
    lz.texto(430, 700, _campo(doc, "_totalIngresos"), familia, 21, "_totalIngresos")
    lz.texto(640, 700, "TOTAL DESCUENTOS", "sans-negrita", 21)
    lz.texto(980, 700, formatos.monto(aux["_totalDescuentos"], doc.estilo_monto), familia, 21)
    lz.texto(640, 800, "LÍQUIDO A RECIBIR:", "sans-negrita", 21)
    lz.texto(980, 800, _campo(doc, "ingresoNeto"), familia, 21, "ingresoNeto")
    lz.linea(150, 980, 520, 980)
    lz.texto(230, 994, "RECIBÍ CONFORME", familia, 20)
    _leyenda(lz, 1100)


def _plantilla_certificado(doc: DocumentoRenderizado, rng: random.Random) -> None:
    lz = doc.lienzo = Lienzo(ANCHO_A4, 1500)
    c, aux = doc.datos.campos, doc.datos.auxiliares
    familia = rng.choice(("serif", "sans"))
    lz.texto(170, 90, "REGISTRO DE LA PROPIEDAD DEL CANTÓN BEMANI", f"{familia}-negrita", 30)
    lz.texto(300, 145, "CERTIFICADO DE PROPIEDAD Y GRAVÁMENES", familia, 24)
    lz.texto(820, 210, f"N.º {aux['_numero']}", familia, 22)
    inscripcion = formatos.fecha(date.fromisoformat(aux["_fechaInscripcion"]), doc.estilo_fecha)
    y = lz.parrafo(
        110,
        290,
        ANCHO_A4 - 220,
        [
            (
                "A petición de parte interesada, el Registrador de la Propiedad certifica que, revisados los"
                " índices y libros a su cargo, consta que",
                None,
            ),
            (c["nombrePropietario"], "nombrePropietario"),
            (", con cédula de ciudadanía N.º", None),
            (c["cedulaPropietario"], "cedulaPropietario"),
            (", es propietario del inmueble signado con la clave catastral", None),
            (c["claveCatastral"], "claveCatastral"),
            (", ubicado en", None),
            (c["direccionInmueble"], "direccionInmueble"),
            (", adquirido mediante escritura pública inscrita el", None),
            (inscripcion, "_fechaInscripcion"),
            (
                ". Sobre dicho inmueble no pesan hipotecas, embargos ni prohibiciones de enajenar a la fecha"
                " de este certificado.",
                None,
            ),
        ],
        familia,
        22,
    )
    caja = lz.texto(110, y + 40, "Dado en BEMANI, el", familia, 22)
    lz.texto(caja.x1 + 12, y + 40, _campo(doc, "fechaEmision"), familia, 22, "fechaEmision")
    lz.linea(420, 1200, 820, 1200)
    lz.texto(460, 1214, "REGISTRADOR DE LA PROPIEDAD", familia, 20)
    _leyenda(lz, 1440)


def _plantilla_planilla(doc: DocumentoRenderizado, rng: random.Random) -> None:
    lz = doc.lienzo = Lienzo(ANCHO_A4, 1400)
    aux = doc.datos.auxiliares
    familia = rng.choice(("sans", "condensada"))
    if aux["_emisor"] == "ELECTRICA":
        emisor, rubros = (
            "EMPRESA ELÉCTRICA BEMANI S.A.",
            ("Energía", "Comercialización", "Alumbrado", "Basura"),
        )
    else:
        emisor, rubros = "AGUA POTABLE BEMANI EP", ("Agua potable", "Cargo fijo", "Alcantarillado", "Basura")
    color = (rng.randint(0, 60), rng.randint(60, 120), rng.randint(90, 160))
    lz.rectangulo(Caja(0, 0, ANCHO_A4, 130), None, color)
    lz.texto(70, 40, emisor, "sans-negrita", 34, color=(255, 255, 255))
    lz.texto(70, 170, "PLANILLA DE CONSUMO", "sans-negrita", 26)
    lz.texto(760, 172, f"CUENTA: {aux['_cuenta']}", familia, 22)
    lz.texto(70, 240, "TITULAR:", familia, 22)
    lz.texto(260, 240, _campo(doc, "nombreTitular"), familia, 22, "nombreTitular")
    lz.texto(70, 285, "DIRECCIÓN:", familia, 22)
    lz.texto(260, 285, _campo(doc, "direccionInmueble"), familia, 22, "direccionInmueble")
    lz.texto(70, 330, "FECHA DE EMISIÓN:", familia, 22)
    lz.texto(330, 330, _campo(doc, "fechaEmision"), familia, 22, "fechaEmision")
    lz.texto(
        760,
        330,
        f"CONSUMO: {aux['_consumo']} {'kWh' if aux['_emisor'] == 'ELECTRICA' else 'm3'}",
        familia,
        22,
    )
    lz.rectangulo(Caja(70, 400, 1170, 760))
    for i, (rubro, valor) in enumerate(zip(rubros, aux["_rubros"].split(","), strict=True)):
        lz.texto(100, 430 + i * 60, rubro, familia, 22)
        lz.texto(880, 430 + i * 60, formatos.monto(valor, doc.estilo_monto), familia, 22)
    lz.texto(70, 810, "PLANILLA ANTERIOR (PAGADA):", "sans-negrita", 28)
    lz.texto(880, 810, _campo(doc, "_saldoAnterior"), "sans-negrita", 28, "_saldoAnterior")
    lz.rectangulo(Caja(600, 880, 1170, 970), NEGRO)
    lz.texto(620, 905, "TOTAL A PAGAR:", "sans-negrita", 28)
    lz.texto(880, 905, _campo(doc, "totalPagar"), "sans-negrita", 28, "totalPagar")
    lz.texto(
        70, 1050, "Pague hasta 15 días después de la emisión para evitar recargos.", familia, 20, color=GRIS
    )
    _leyenda(lz, 1340)


_PLANTILLAS = {
    TipoDocumento.CEDULA: _plantilla_cedula,
    TipoDocumento.CONTRATO_ARRIENDO: _plantilla_contrato,
    TipoDocumento.ROL_DE_PAGOS: _plantilla_rol,
    TipoDocumento.CERTIFICADO_PROPIEDAD: _plantilla_certificado,
    TipoDocumento.PLANILLA_SERVICIOS: _plantilla_planilla,
}
