from __future__ import annotations

import csv
import json
import random
from datetime import date
from pathlib import Path

import numpy as np
import pytest
from idp.domain.campos import especificaciones
from idp.domain.modelos import TipoDocumento
from idp.domain.reglas.identificacion import cedula_valida

from idp_ml.sintetico import archivos, degradaciones
from idp_ml.sintetico.alteraciones import CopiaMovimiento, EdicionTexto, fraude_semantico, fraude_visual
from idp_ml.sintetico.corpus import ConfigCorpus, Muestra, generar
from idp_ml.sintetico.lienzo import Caja, Lienzo, repartir, texto_plano
from idp_ml.sintetico.plantillas import LEYENDA, generar_datos, renderizar

REFERENCIA = date(2026, 11, 15)


def _bgr(lienzo: Lienzo) -> np.ndarray:
    return np.ascontiguousarray(np.asarray(lienzo.imagen)[..., ::-1])


def test_parrafo_no_corta_un_campo_entre_lineas() -> None:
    lienzo = Lienzo(400, 300)
    partes: list[tuple[str, str | None]] = [
        ("Texto de relleno " * 3, None),
        ("JUAN CARLOS PÉREZ LÓPEZ", "nombre"),
        (", con cédula", None),
    ]
    lienzo.parrafo(10, 10, 300, partes, tamano=20)
    cajas = [p.caja for p in lienzo.palabras if p.campo == "nombre"]
    # Misma línea: las cajas varían solo por la altura de cada glifo (tildes), no por un salto de línea.
    assert max(c.y1 for c in cajas) - min(c.y0 for c in cajas) < 20 * 1.45
    assert len({p.segmento for p in lienzo.palabras if p.campo == "nombre"}) == 1
    assert texto_plano(lienzo.palabras).count("PÉREZ") == 1
    assert "LÓPEZ," in texto_plano(lienzo.palabras)  # la coma va pegada a la palabra anterior


def test_repartir_mantiene_las_palabras_dentro_de_la_caja() -> None:
    caja = Caja(100, 10, 400, 40)
    partes = repartir("UNO DOS TRES", caja)
    assert [p for p, _ in partes] == ["UNO", "DOS", "TRES"]
    assert partes[0][1].x0 == 100 and partes[-1][1].x1 <= 401


@pytest.mark.parametrize("tipo", list(TipoDocumento))
def test_plantilla_imprime_todos_los_campos_y_la_leyenda(tipo: TipoDocumento) -> None:
    rng = random.Random(f"plantilla:{tipo.value}")
    doc = renderizar(generar_datos(tipo, rng, REFERENCIA), rng)
    impresos = {p.campo for p in doc.lienzo.palabras if p.campo}
    assert {spec.nombre for spec in especificaciones(tipo)} <= impresos
    assert LEYENDA.split()[0] in texto_plano(doc.lienzo.palabras)


@pytest.mark.parametrize("tipo", [TipoDocumento.CEDULA, TipoDocumento.CONTRATO_ARRIENDO])
def test_fraude_semantico_viola_una_regla(tipo: TipoDocumento) -> None:
    for semilla in range(20):
        rng = random.Random(semilla)
        datos = generar_datos(tipo, rng, REFERENCIA)
        resultado = fraude_semantico(datos, rng, REFERENCIA)
        assert resultado is not None
        alterados, motivo = resultado
        cambios = {k for k in datos.campos if datos.campos[k] != alterados.campos[k]}
        assert len(cambios) == 1
        (campo,) = cambios
        if "verificador" in motivo:
            assert not cedula_valida(alterados.campos[campo])
        elif campo == "fechaExpiracion":
            assert date.fromisoformat(alterados.campos[campo]) < REFERENCIA
        elif campo == "fechaFin":
            assert alterados.campos["fechaFin"] < alterados.campos["fechaInicio"]


def test_fraude_visual_cambia_la_imagen_solo_en_la_zona_editada() -> None:
    encontradas = set()
    for semilla in range(40):
        rng = random.Random(semilla)
        doc = renderizar(generar_datos(TipoDocumento.ROL_DE_PAGOS, rng, REFERENCIA), rng)
        edicion = fraude_visual(doc, rng, REFERENCIA)
        encontradas.add(type(edicion).__name__)
        original = _bgr(doc.lienzo)
        editada = edicion.aplicar_limpia(original)
        diferencia = np.any(original != editada, axis=2)
        assert diferencia.any(), edicion.descripcion
        # Lo editado es una franja pequeña del documento, no la página entera.
        assert diferencia.mean() < 0.05
        assert edicion.campos and set(edicion.textos) <= set(edicion.campos)
    assert {EdicionTexto.__name__, CopiaMovimiento.__name__} <= encontradas


@pytest.mark.parametrize("modo", ["digital", "escaneo", "foto"])
def test_captura_proyecta_cajas_dentro_de_la_imagen(modo: degradaciones.Modo) -> None:
    rng = random.Random(9)
    captura = degradaciones.muestrear(rng, 800, 600, modo)
    imagen = degradaciones.capturar(np.full((600, 800, 3), 255, np.uint8), captura)
    ancho, alto = captura.tamano
    assert imagen.shape == (alto, ancho, 3)
    caja = degradaciones.proyectar_caja(Caja(100, 100, 300, 140), captura)
    assert 0 <= caja.x0 < caja.x1 <= ancho and 0 <= caja.y0 < caja.y1 <= alto


def test_captura_ilegible_pierde_detalle() -> None:
    rng = random.Random(10)
    lienzo = Lienzo(800, 300)
    lienzo.texto(20, 100, "TEXTO NÍTIDO DE PRUEBA 0123456789", tamano=30)
    nitida = degradaciones.capturar(_bgr(lienzo), degradaciones.muestrear(rng, 800, 300, "digital"))
    borrosa = degradaciones.capturar(_bgr(lienzo), degradaciones.muestrear(rng, 800, 300, "digital", True))
    assert borrosa.std() < nitida.std() * 0.6


def test_pdf_con_actualizacion_incremental() -> None:
    from datetime import UTC, datetime

    imagen = np.full((200, 200, 3), 255, np.uint8)
    contenido = archivos.pdf(imagen, "Generador", datetime(2026, 1, 1, tzinfo=UTC))
    assert contenido.startswith(b"%PDF") and contenido.count(b"%%EOF") == 1
    editado = archivos.actualizacion_incremental(contenido, "Adobe Acrobat", datetime(2026, 2, 1, tzinfo=UTC))
    assert editado.startswith(contenido) and editado.count(b"%%EOF") == 2
    assert b"/Prev" in editado and b"Adobe Acrobat" in editado


def _filas(raiz: Path, tipo: TipoDocumento) -> list[dict[str, str]]:
    with (raiz / f"{tipo.value.lower()}.csv").open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def test_corpus_con_el_formato_del_leeme(corpus_pequeno: tuple[Path, list[Muestra]]) -> None:
    raiz, muestras = corpus_pequeno
    assert len(muestras) == 7 * len(TipoDocumento)
    for tipo in TipoDocumento:
        filas = _filas(raiz, tipo)
        assert len(filas) == 7
        columnas = ["archivo", "etiqueta", "motivo", "nombreDeclarado", "identificacionDeclarada"]
        assert list(filas[0])[:5] == columnas
        assert {spec.nombre for spec in especificaciones(tipo)} <= set(filas[0])
        for fila in filas:
            assert (raiz / fila["archivo"]).is_file()
            assert fila["etiqueta"] in {"VALIDO", "FRAUDE", "ILEGIBLE"}
            assert fila["particion"] in {"entrenamiento", "validacion", "prueba"}
            assert bool(fila["motivo"]) == (fila["etiqueta"] != "VALIDO")
    etiquetas = [m.etiqueta for m in muestras]
    assert "FRAUDE" in etiquetas and "ILEGIBLE" in etiquetas


def test_anotaciones_manifiesto_y_label_studio(corpus_pequeno: tuple[Path, list[Muestra]]) -> None:
    raiz, muestras = corpus_pequeno
    anotaciones = [
        json.loads(linea) for linea in (raiz / "anotaciones.jsonl").read_text("utf-8").splitlines()
    ]
    assert len(anotaciones) == len(muestras)
    for anotacion in anotaciones:
        assert anotacion["texto"] and anotacion["palabras"]
        for palabra in anotacion["palabras"]:
            x0, y0, x1, y1 = palabra["caja"]
            assert 0 <= x0 < x1 <= anotacion["ancho"] + 1 and 0 <= y0 < y1 <= anotacion["alto"] + 1
    manifiesto = json.loads((raiz / "manifiesto.json").read_text("utf-8"))
    assert manifiesto["total"] == len(muestras) and manifiesto["semilla"] == 7
    assert "CC BY" in manifiesto["licencia"]
    tareas = json.loads((raiz / "label_studio" / "tareas.json").read_text("utf-8"))
    assert len(tareas) == sum(not m.archivo.endswith(".pdf") for m in muestras)
    assert "<RectangleLabels" in (raiz / "label_studio" / "config.xml").read_text("utf-8")


def test_misma_semilla_mismo_corpus(tmp_path: Path) -> None:
    config = ConfigCorpus(tmp_path / "a", por_tipo=4, semilla=11, tipos=(TipoDocumento.CEDULA,))
    primero = generar(config)
    segundo = generar(ConfigCorpus(tmp_path / "b", por_tipo=4, semilla=11, tipos=(TipoDocumento.CEDULA,)))
    assert [(m.archivo, m.etiqueta, m.campos) for m in primero] == [
        (m.archivo, m.etiqueta, m.campos) for m in segundo
    ]
    for m in primero:
        assert (tmp_path / "a" / m.archivo).read_bytes() == (tmp_path / "b" / m.archivo).read_bytes()
