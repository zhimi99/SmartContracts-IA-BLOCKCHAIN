"""Datos ficticios con formato ecuatoriano: personas, cédulas, RUC, empresas e inmuebles de BEMANI.

Ningún dato corresponde a una persona real: los nombres se combinan al azar y las cédulas se generan con
un dígito verificador válido, pero sin relación con el Registro Civil.
"""

from __future__ import annotations

import random
from dataclasses import dataclass
from datetime import date, timedelta

from idp.domain.reglas.identificacion import cedula_valida, ruc_valido

APELLIDOS = (
    "ANDRADE",
    "VERA",
    "PÉREZ",
    "LÓPEZ",
    "ZAMBRANO",
    "MOREIRA",
    "CEDEÑO",
    "MACÍAS",
    "VILLACÍS",
    "GUERRERO",
    "TORRES",
    "MORA",
    "SALAZAR",
    "CEVALLOS",
    "PAREDES",
    "CHÁVEZ",
    "BRAVO",
    "QUEZADA",
    "JARAMILLO",
    "ORTIZ",
    "CASTILLO",
    "NARVÁEZ",
    "ESPINOZA",
    "ROMERO",
    "AGUIRRE",
    "PALACIOS",
    "MENÉNDEZ",
    "VÉLEZ",
    "BAQUERIZO",
    "INTRIAGO",
    "ALCÍVAR",
    "LOOR",
    "MERA",
    "SOLÓRZANO",
    "PONCE",
    "BARRETO",
    "VALAREZO",
    "CAMPOVERDE",
    "ÁLVAREZ",
    "SARMIENTO",
    "PESANTEZ",
    "OCHOA",
    "CALLE",
    "ULLOA",
    "TENESACA",
    "GUAMÁN",
    "QUISPE",
    "YÉPEZ",
    "ARIAS",
    "MUÑOZ",
    "HIDALGO",
    "FIERRO",
    "ESTRADA",
    "RIVADENEIRA",
    "SALTOS",
    "TAPIA",
    "BENÍTEZ",
    "COELLO",
)
NOMBRES_F = (
    "MARÍA",
    "JOSÉ",
    "FERNANDA",
    "GABRIELA",
    "DANIELA",
    "ANDREA",
    "VALERIA",
    "CAMILA",
    "LUCÍA",
    "PAOLA",
    "KARLA",
    "XIMENA",
    "NATALY",
    "JESSICA",
    "ROSA",
    "ELENA",
    "MÓNICA",
    "VERÓNICA",
    "SOFÍA",
    "ISABEL",
    "DIANA",
    "CAROLINA",
    "PATRICIA",
    "TATIANA",
    "MAGDALENA",
    "BEATRIZ",
    "NOEMÍ",
    "SILVIA",
)
NOMBRES_M = (
    "LUIS",
    "ALBERTO",
    "CARLOS",
    "JUAN",
    "JORGE",
    "ANDRÉS",
    "DIEGO",
    "FERNANDO",
    "MIGUEL",
    "ÁNGEL",
    "PABLO",
    "DAVID",
    "SEBASTIÁN",
    "MAURICIO",
    "XAVIER",
    "WILSON",
    "EDISON",
    "FREDDY",
    "BYRON",
    "RAMIRO",
    "HÉCTOR",
    "OSWALDO",
    "GUSTAVO",
    "RAÚL",
    "IVÁN",
    "PATRICIO",
    "MARCELO",
    "ESTEBAN",
)
EMPRESAS = (
    "COMERCIAL ANDINA",
    "DISTRIBUIDORA DEL PACÍFICO",
    "SERVICIOS INTEGRALES BEMANI",
    "AGROEXPORT LITORAL",
    "CONSTRUCTORA MANABITA",
    "TECNOLOGÍAS DEL SUR",
    "LOGÍSTICA COSTERA",
    "ALIMENTOS LA CAMPIÑA",
    "FARMACIAS UNIÓN",
    "TRANSPORTES RUTA VERDE",
    "INDUSTRIAS EL ROBLE",
    "SEGURIDAD TOTAL",
    "CLÍNICA SANTA INÉS",
    "EDUCATIVA NUEVO HORIZONTE",
    "PESQUERA BAHÍA AZUL",
    "HOTELES MIRAMAR",
)
SOCIEDADES = ("S.A.", "CÍA. LTDA.", "S.A.S.")
CALLES = (
    "AV. PRINCIPAL",
    "AV. DE LOS CEIBOS",
    "CALLE LOS ALMENDROS",
    "CALLE 5 DE JUNIO",
    "AV. CIRCUNVALACIÓN",
    "PASAJE LAS ORQUÍDEAS",
    "CALLE GUAYACANES",
    "AV. DEL MAR",
    "CALLE LOS SAMANES",
    "AV. SIMÓN BOLÍVAR",
)
SECTORES = ("ETAPA 1", "ETAPA 2", "ETAPA 3", "SECTOR NORTE", "SECTOR SUR", "SECTOR CENTRAL")
CIUDADES_EMISION = ("PORTOVIEJO", "MANTA", "QUITO", "GUAYAQUIL", "CUENCA", "LOJA", "AMBATO", "MACHALA")


@dataclass(frozen=True)
class Persona:
    apellidos: str
    nombres: str
    cedula: str
    fecha_nacimiento: date
    sexo: str

    @property
    def nombre_completo(self) -> str:
        """Formato del documento de identidad: apellidos y luego nombres."""
        return f"{self.apellidos} {self.nombres}"

    @property
    def nombre_natural(self) -> str:
        """Formato de contratos y planillas: nombres y luego apellidos."""
        return f"{self.nombres} {self.apellidos}"


@dataclass(frozen=True)
class Empresa:
    razon_social: str
    ruc: str


@dataclass(frozen=True)
class Inmueble:
    direccion: str
    clave_catastral: str


def digito_verificador_cedula(nueve: str) -> int:
    """Módulo 10 sobre los nueve primeros dígitos (mismo algoritmo que valida el dominio)."""
    suma = 0
    for i, c in enumerate(nueve):
        producto = int(c) * (2 if i % 2 == 0 else 1)
        suma += producto - 9 if producto > 9 else producto
    return (10 - suma % 10) % 10


def generar_cedula(rng: random.Random) -> str:
    provincia = rng.choice([*range(1, 25), 30])
    nueve = f"{provincia:02d}{rng.randint(0, 5)}{rng.randint(0, 999_999):06d}"
    cedula = nueve + str(digito_verificador_cedula(nueve))
    assert cedula_valida(cedula)
    return cedula


def cedula_con_verificador_erroneo(cedula: str, rng: random.Random) -> str:
    """Misma cédula con otro dígito verificador: el formato luce correcto pero el módulo 10 falla."""
    otro = rng.choice([d for d in "0123456789" if d != cedula[9]])
    return cedula[:9] + otro


def generar_ruc_sociedad(rng: random.Random) -> str:
    coeficientes = (4, 3, 2, 7, 6, 5, 4, 3, 2)
    while True:
        provincia = rng.randint(1, 24)
        base = [*divmod(provincia, 10), 9, *(rng.randint(0, 9) for _ in range(6))]
        resto = sum(d * c for d, c in zip(base, coeficientes, strict=True)) % 11
        verificador = 0 if resto == 0 else 11 - resto
        if verificador == 10:
            continue
        ruc = "".join(map(str, base)) + str(verificador) + "001"
        assert ruc_valido(ruc)
        return ruc


def generar_persona(rng: random.Random, referencia: date, edad: tuple[int, int] = (21, 70)) -> Persona:
    sexo = rng.choice("FM")
    nombres = NOMBRES_F if sexo == "F" else NOMBRES_M
    primero, segundo = rng.sample(nombres, 2)
    paterno, materno = rng.sample(APELLIDOS, 2)
    anios = rng.randint(*edad)
    nacimiento = referencia - timedelta(days=anios * 365 + rng.randint(0, 364))
    return Persona(f"{paterno} {materno}", f"{primero} {segundo}", generar_cedula(rng), nacimiento, sexo)


def generar_empresa(rng: random.Random) -> Empresa:
    return Empresa(f"{rng.choice(EMPRESAS)} {rng.choice(SOCIEDADES)}", generar_ruc_sociedad(rng))


def generar_inmueble(rng: random.Random) -> Inmueble:
    manzana, villa = rng.randint(1, 48), rng.randint(1, 30)
    if rng.random() < 0.5:
        direccion = f"BEMANI {rng.choice(SECTORES)} MANZANA {manzana} VILLA {villa}"
    else:
        direccion = f"BEMANI {rng.choice(CALLES)} Y CALLE {rng.randint(1, 20)} LOTE {villa}"
    clave = f"13-{rng.randint(1, 22):02d}-{manzana:02d}-{villa:03d}-{rng.randint(0, 9):03d}"
    return Inmueble(direccion, clave)


def monto(rng: random.Random, minimo: float, maximo: float, paso: float = 0.01) -> str:
    """Monto en USD con punto decimal y dos decimales, formato de las etiquetas del corpus."""
    pasos = int((maximo - minimo) / paso)
    return f"{minimo + rng.randint(0, pasos) * paso:.2f}"
