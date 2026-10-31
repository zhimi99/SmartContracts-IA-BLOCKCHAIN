from __future__ import annotations

import json
import math
from pathlib import Path

import pytest
from idp.infrastructure.forense.analizador import TECNICAS

from idp_ml.cli import main
from idp_ml.evaluacion import forense, metricas
from idp_ml.evaluacion.corpus import leer
from idp_ml.evaluacion.metricas import Resultado
from idp_ml.evaluacion.pipeline import ConfigEvaluacion, evaluar, informe
from idp_ml.evaluacion.seguimiento import CorridaLocal, _clave, corrida
from idp_ml.sintetico.corpus import Muestra


def _resultado(etiqueta: str, decision: str, tecnica: str = "", segundos: float = 1.0) -> Resultado:
    return Resultado(
        "a.jpg", "CEDULA", etiqueta, tecnica, decision, {"cedula": "1"}, {"cedula": "1"}, (), segundos
    )


def test_cer_y_wer() -> None:
    assert metricas.cer("HOLA MUNDO", "HOLA  MUNDO") == 0
    assert metricas.cer("HOLA", "HOLX") == pytest.approx(0.25)
    assert metricas.wer("UNO DOS TRES", "UNO TRES") == pytest.approx(1 / 3)
    assert metricas.cer("", "") == 0


def test_resumen_de_decisiones() -> None:
    resultados = [
        _resultado("FRAUDE", "RECHAZADO", "semantico"),
        _resultado("FRAUDE", "APROBADO", "EdicionTexto"),
        _resultado("VALIDO", "APROBADO"),
        _resultado("VALIDO", "REVISION_HUMANA"),
    ]
    resumen = metricas.resumen_decision(resultados)
    assert resumen["fraude_detectado"] == 0.5 and resumen["valido_aprobado"] == 0.5
    assert math.isnan(resumen["ilegible_no_aprobado"])
    assert metricas.matriz_decision(resultados)["FRAUDE"] == {
        "APROBADO": 1,
        "REVISION_HUMANA": 0,
        "RECHAZADO": 1,
    }
    assert metricas.deteccion_por_tecnica(resultados)["EdicionTexto"]["detectado"] == 0
    assert metricas.exactitud_campos(resultados) == {"CEDULA.cedula": 1.0}
    assert metricas.latencias(resultados)["latencia_p50_s"] == 1.0


def test_calibracion_forense_en_el_cuantil_de_los_validos() -> None:
    mediciones = [
        forense.Medicion(f"{i}.jpg", "VALIDO", "ninguna", {t: i / 100 for t in TECNICAS}, 0.0)
        for i in range(100)
    ]
    mediciones.append(forense.Medicion("f.jpg", "FRAUDE", "EdicionTexto", {t: 5.0 for t in TECNICAS}, 0.9))
    calibracion = forense.calibrar(mediciones, fpr_objetivo=0.05)
    for tecnica in TECNICAS:
        assert calibracion.tecnicas[tecnica].umbral == pytest.approx(0.94, abs=0.01)
    resultado = forense.evaluar(mediciones, calibracion)
    assert resultado["VALIDO"]["combinado"] <= 0.06
    assert resultado["FRAUDE:EdicionTexto"]["combinado"] == 1.0
    assert resultado["FRAUDE:visual"]["metadatos"] == 1.0
    with pytest.raises(ValueError):
        forense.calibrar(mediciones[:10])


def test_corrida_local_y_claves_de_mlflow(tmp_path: Path) -> None:
    with corrida("experimento", "nombre", tmp_path) as c:
        assert isinstance(c, CorridaLocal)
        c.parametros({"a": 1})
        c.metricas({"m": 0.5})
        c.json({"x": [1]}, "x.json")
    registro = json.loads((tmp_path / "corrida.json").read_text("utf-8"))
    assert registro == {"parametros": {"a": 1}, "metricas": {"m": 0.5}}
    assert _clave("tecnica.Edición:lavado") == "tecnica.Edición_lavado"


def test_corrida_en_mlflow_con_sqlite(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("MLFLOW_TRACKING_URI", f"sqlite:///{tmp_path / 'mlflow.db'}")
    monkeypatch.chdir(tmp_path)
    import mlflow

    with corrida("idp-prueba", "unitaria") as c:
        c.parametros({"corpus": "mini"})
        c.metricas({"fraude_detectado": 0.7, "nan": float("nan")})
        corrida_id = mlflow.active_run().info.run_id  # type: ignore[union-attr]
    datos = mlflow.get_run(corrida_id).data
    assert datos.metrics == {"fraude_detectado": 0.7}
    assert datos.params == {"corpus": "mini"}


def test_evaluacion_de_punta_a_punta(corpus_pequeno: tuple[Path, list[Muestra]]) -> None:
    raiz, muestras = corpus_pequeno
    corpus = leer(raiz)
    assert len(corpus.ejemplos) == len(muestras)
    assert corpus.referencia.isoformat() == "2026-11-15"
    resultados = evaluar(ConfigEvaluacion(particion="todas"), corpus)
    datos = informe(resultados)
    decision = datos["decision"]
    assert isinstance(decision, dict)
    # Con el extractor de referencia los válidos se aprueban y los ilegibles nunca.
    assert decision["valido_aprobado"] >= 0.8
    assert decision["ilegible_no_aprobado"] == 1.0
    assert decision["fraude_detectado"] > 0
    semanticos = [r for r in resultados if r.etiqueta == "FRAUDE" and r.tecnica == "semantico"]
    assert all(r.decision != "APROBADO" for r in semanticos)


def test_cli_generar_y_evaluar(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    salida = tmp_path / "corpus"
    main(["generar", "--salida", str(salida), "--por-tipo", "3", "--semilla", "3"])
    assert "15 documentos" in capsys.readouterr().out
    main(["evaluar", "--corpus", str(salida), "--particion", "todas", "--local", str(tmp_path / "corrida")])
    impreso = json.loads(capsys.readouterr().out)
    assert impreso["n"] == 15
    registro = json.loads((tmp_path / "corrida" / "corrida.json").read_text("utf-8"))
    assert registro["parametros"]["corpus_semilla"] == 3
    assert "fraude_detectado" in registro["metricas"]
