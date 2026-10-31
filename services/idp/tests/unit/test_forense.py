"""Análisis forense: ELA, metadatos, adaptador compuesto y su efecto en la decisión (política v2)."""

from __future__ import annotations

import io
from datetime import UTC, datetime

import cv2
import numpy as np
import pytest
from PIL import Image

from idp.application.validar_documento import SolicitudValidacion, ValidarDocumento
from idp.domain.forense import AnalisisForense, IndicioForense
from idp.domain.modelos import ContextoValidacion, Decision, Severidad, TipoDocumento
from idp.domain.politica import POLITICA_V2, PoliticaValidacion
from idp.domain.reglas.motor import evaluar
from idp.infrastructure.firmante_eip712 import FirmanteEip712
from idp.infrastructure.forense import metadatos
from idp.infrastructure.forense.analizador import AnalizadorForense, CalibracionForense
from idp.infrastructure.forense.comun import Calibracion, decodificar
from idp.infrastructure.forense.ela import estadistico_ela
from tests.apoyo import AHORA, HOY, ExtractorFake, ForenseFake, PreprocesadorFake, documento


def _documento(semilla: int = 7) -> np.ndarray:
    """Página con varias líneas de texto y ruido de escáner, guardada una vez en JPEG de calidad baja."""
    gen = np.random.default_rng(semilla)
    pagina = np.full((700, 900, 3), 245, np.uint8)
    for i in range(12):
        cv2.putText(pagina, f"LINEA {i} DEL CONTRATO 0912345678", (40, 60 + i * 50), 0, 0.9, (30, 30, 30), 2)
    pagina = np.clip(pagina + gen.normal(0, 4, pagina.shape), 0, 255).astype(np.uint8)
    pagina = cv2.GaussianBlur(pagina, (0, 0), 0.8)
    return _jpeg(pagina, 70)


def _jpeg(imagen: np.ndarray, calidad: int) -> np.ndarray:
    ok, buffer = cv2.imencode(".jpg", imagen, [cv2.IMWRITE_JPEG_QUALITY, calidad])
    assert ok
    decodificada = decodificar(buffer.tobytes())
    assert decodificada is not None
    return decodificada


def _editar(imagen: np.ndarray) -> np.ndarray:
    """Tapa un valor con el color del papel y escribe otro nítido encima, sin ruido ni compresión previa."""
    editada = imagen.copy()
    cv2.rectangle(editada, (520, 330), (880, 370), (245, 245, 245), -1)
    cv2.putText(editada, "0999999999", (540, 360), 0, 0.9, (30, 30, 30), 2)
    return editada


def _bytes_jpeg(imagen: np.ndarray, calidad: int = 92, software: str | None = None) -> bytes:
    pil = Image.fromarray(cv2.cvtColor(imagen, cv2.COLOR_BGR2RGB))
    exif = Image.Exif()
    if software:
        exif[305] = software
    salida = io.BytesIO()
    pil.save(salida, "JPEG", quality=calidad, exif=exif.tobytes() if software else b"")
    return salida.getvalue()


def _pdf(imagen: np.ndarray, productor: str = "HP Scan") -> bytes:
    pil = Image.fromarray(cv2.cvtColor(imagen, cv2.COLOR_BGR2RGB))
    salida = io.BytesIO()
    pil.save(salida, "PDF", resolution=150, quality=90, producer=productor)
    return salida.getvalue()


def test_calibracion_pone_el_umbral_en_0_5() -> None:
    calibracion = Calibracion(umbral=2.0, escala=0.5)
    assert calibracion.puntuar(2.0) == 0.5
    assert calibracion.puntuar(4.0) > 0.95
    assert calibracion.puntuar(0.0) < 0.05


def test_indicio_fuera_de_rango_es_un_error() -> None:
    with pytest.raises(ValueError, match="puntuacion"):
        IndicioForense("ela", 1.5, "x")


def test_analisis_puntuacion_por_tecnica_y_maxima() -> None:
    analisis = AnalisisForense((IndicioForense("ela", 0.7, "a"), IndicioForense("metadatos", 0.9, "b")))
    assert analisis.puntuacion("ela") == 0.7
    assert analisis.puntuacion("ruido") == 0.0
    assert analisis.maxima() == 0.9
    assert AnalisisForense().maxima() == 0.0


def test_ela_resalta_el_texto_pegado_despues_de_la_captura() -> None:
    original = _documento()
    autentico = estadistico_ela(_jpeg(original, 92))
    editado = estadistico_ela(_jpeg(_editar(original), 92))
    assert editado > autentico * 1.3


def test_ela_de_una_imagen_sin_texto_es_cero() -> None:
    assert estadistico_ela(np.full((200, 200, 3), 250, np.uint8)) == 0.0


@pytest.mark.parametrize(
    ("software", "esperada"),
    [("Adobe Photoshop 26.1 (Windows)", 0.9), ("A546EXXU5BXK1", 0.0), (None, 0.0)],
)
def test_metadatos_de_imagen(software: str | None, esperada: float) -> None:
    contenido = _bytes_jpeg(_documento(), software=software)
    (indicio,) = metadatos.analizar_imagen(contenido)
    assert indicio.puntuacion == esperada


def test_metadatos_de_un_archivo_que_no_es_imagen() -> None:
    assert metadatos.analizar_imagen(b"no es una imagen") == []


def test_metadatos_pdf_editor_y_revisiones() -> None:
    base = b"%PDF-1.4\n...\n%%EOF\n"
    assert metadatos.analizar_pdf(base, "HP Scan", "")[0].puntuacion == 0.0
    (editor,) = metadatos.analizar_pdf(base, "iLovePDF", "")
    assert editor.puntuacion == 0.9
    (revision,) = metadatos.analizar_pdf(base + b"1 0 obj\n%%EOF\n", "HP Scan", "")
    assert revision.puntuacion == 0.6
    (firmado,) = metadatos.analizar_pdf(base + b"/ByteRange [0 1 2 3]\n%%EOF\n", "HP Scan", "")
    assert firmado.puntuacion == 0.2


def test_analizador_jpeg_editado_supera_el_umbral() -> None:
    calibracion = CalibracionForense(
        {"ela": Calibracion(umbral=estadistico_ela(_jpeg(_documento(), 92)) * 1.15, escala=0.1)}
    )
    analizador = AnalizadorForense(calibracion)
    autentico = analizador.analizar(_bytes_jpeg(_documento()), "image/jpeg")
    editado = analizador.analizar(_bytes_jpeg(_editar(_documento()), software="GIMP 3.0.4"), "image/jpeg")
    assert autentico.puntuacion("ela") < 0.5
    assert autentico.puntuacion("metadatos") == 0.0
    assert editado.puntuacion("ela") > 0.5
    assert editado.puntuacion("metadatos") == 0.9
    assert analizador.version == "f1"


def test_analizador_pdf_usa_el_jpeg_embebido_y_los_metadatos() -> None:
    analizador = AnalizadorForense()
    contenido = _pdf(_documento(), productor="Sejda PDF Desktop")
    estadisticos = analizador.estadisticos(contenido, "application/pdf")
    assert set(estadisticos) == {"ela"}
    analisis = analizador.analizar(contenido, "application/pdf")
    assert analisis.puntuacion("metadatos") == 0.9


def test_analizador_tolera_archivos_corruptos() -> None:
    analizador = AnalizadorForense()
    assert analizador.analizar(b"%PDF-roto", "application/pdf").indicios == ()
    assert analizador.estadisticos(b"\x89PNG roto", "image/png") == {}


def _contexto(*indicios: IndicioForense) -> ContextoValidacion:
    return ContextoValidacion(fecha_referencia=HOY, forense=AnalisisForense(indicios))


def test_regla_forense_solo_en_politica_v2_y_sobre_el_umbral() -> None:
    doc = documento(TipoDocumento.CEDULA)
    contexto = _contexto(IndicioForense("ela", 0.8, "zona editada"), IndicioForense("metadatos", 0.1, "-"))
    assert evaluar(doc, contexto, PoliticaValidacion()) == []
    (hallazgo,) = evaluar(doc, contexto, POLITICA_V2)
    assert hallazgo.campo == "documento"
    assert hallazgo.severidad is Severidad.ADVERTENCIA
    assert "ela" in hallazgo.mensaje
    assert hallazgo.confianza == 0.8
    assert POLITICA_V2.decidir(doc, [hallazgo])[0] is Decision.REVISION_HUMANA


def _caso(clave: str, forense: ForenseFake | None, politica: PoliticaValidacion) -> ValidarDocumento:
    return ValidarDocumento(
        preprocesador=PreprocesadorFake(),
        extractor=ExtractorFake(documento(TipoDocumento.CEDULA), version="claude-opus-5-5"),
        firmante=FirmanteEip712(clave, 1337),
        politica=politica,
        reloj=lambda: AHORA,
        forense=forense,
    )


def test_caso_de_uso_envia_el_archivo_original_al_forense(clave_privada: str) -> None:
    forense = ForenseFake(IndicioForense("ela", 0.9, "zona editada"))
    caso = _caso(clave_privada, forense, POLITICA_V2)
    firmado = caso.ejecutar(SolicitudValidacion(TipoDocumento.CEDULA, b"original", "image/jpeg"))
    assert forense.llamadas == [(8, "image/jpeg")]
    assert firmado.resultado.decision is Decision.REVISION_HUMANA
    assert firmado.resultado.model_version == "claude-opus-5-5/p2"
    assert firmado.resultado.emitido_en == datetime(2027, 1, 15, 12, tzinfo=UTC)


@pytest.mark.parametrize(
    ("forense", "politica"), [(ForenseFake(), PoliticaValidacion()), (None, POLITICA_V2)]
)
def test_forense_y_politica_v2_van_juntos(
    clave_privada: str, forense: ForenseFake | None, politica: PoliticaValidacion
) -> None:
    with pytest.raises(ValueError, match="política v2"):
        _caso(clave_privada, forense, politica)
