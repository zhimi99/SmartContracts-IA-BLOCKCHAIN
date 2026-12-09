"""Línea de órdenes `idp-ml`: corpus sintético, calibración del forense y evaluación con MLflow."""

from __future__ import annotations

import argparse
import json
from datetime import date
from pathlib import Path
from typing import Any


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="idp-ml", description=__doc__)
    sub = parser.add_subparsers(dest="orden", required=True)

    gen = sub.add_parser("generar", help="Genera el corpus sintético con el formato de dataset/LEEME.md")
    gen.add_argument("--salida", type=Path, required=True)
    gen.add_argument("--por-tipo", type=int, default=100)
    gen.add_argument("--semilla", type=int, default=20261030)
    gen.add_argument("--referencia", type=date.fromisoformat, default=date(2026, 11, 15))

    fun = sub.add_parser("funcionales", help="Genera los 30 documentos de las pruebas funcionales F-01..F-30")
    fun.add_argument("--salida", type=Path, required=True)
    fun.add_argument("--semilla", type=int, default=20261209)
    fun.add_argument(
        "--referencia", type=date.fromisoformat, default=None, help="Por defecto, la fecha de hoy"
    )

    def comunes(p: argparse.ArgumentParser) -> None:
        p.add_argument("--corpus", type=Path, required=True)
        p.add_argument("--local", type=Path, help="Escribe los resultados en esta carpeta en lugar de MLflow")

    cal = sub.add_parser("calibrar-forense", help="Calibra el forense en validación y lo evalúa en prueba")
    comunes(cal)
    cal.add_argument("--fpr", type=float, default=0.03, help="Tasa de falsos positivos objetivo por técnica")

    ev = sub.add_parser("evaluar", help="Evalúa el caso de uso completo sobre una partición")
    comunes(ev)
    ev.add_argument(
        "--extractor", default="referencia", choices=["referencia", "claude", "local", "respaldo", "consenso"]
    )
    ev.add_argument("--sin-forense", action="store_true")
    ev.add_argument("--ocr", default="ninguno", choices=["ninguno", "tesseract", "paddle"])
    ev.add_argument("--particion", default="prueba")
    ev.add_argument("--modelos", type=Path, help="Clasificador y NER en ONNX: política v3 (requiere --ocr)")
    ev.add_argument(
        "--alucinacion", type=float, default=0.0, help="Proporción de documentos con un campo falso"
    )

    ocr = sub.add_parser("evaluar-ocr", help="CER y WER de Tesseract con y sin preprocesamiento OpenCV")
    comunes(ocr)
    ocr.add_argument("--particion", default="prueba")

    tex = sub.add_parser(
        "entrenar-texto", help="Entrena y exporta a ONNX el clasificador de tipo y el NER, y los evalúa"
    )
    comunes(tex)
    tex.add_argument("--salida", type=Path, required=True, help="Carpeta de los modelos exportados")
    tex.add_argument("--base", default="desde-cero", help="desde-cero o un modelo de Hugging Face")
    tex.add_argument("--epocas", type=int, default=None, help="Por defecto 12 desde cero y 4 al afinar")
    tex.add_argument("--copias", type=int, default=3, help="Copias con ruido de OCR por documento")
    tex.add_argument("--hilos", type=int, default=None)
    tex.add_argument("--sin-ocr", action="store_true", help="No evalúa sobre el texto real de Tesseract")

    args = parser.parse_args(argv)
    match args.orden:
        case "generar":
            _generar(args)
        case "funcionales":
            _funcionales(args)
        case "calibrar-forense":
            _calibrar(args)
        case "evaluar":
            _evaluar(args)
        case "evaluar-ocr":
            _evaluar_ocr(args)
        case "entrenar-texto":
            _entrenar_texto(args)


def _generar(args: argparse.Namespace) -> None:
    from idp_ml.sintetico.corpus import ConfigCorpus, generar

    muestras = generar(ConfigCorpus(args.salida, args.por_tipo, args.semilla, args.referencia))
    print(f"{len(muestras)} documentos en {args.salida}")


def _funcionales(args: argparse.Namespace) -> None:
    from idp_ml.sintetico.funcionales import generar

    casos = generar(args.salida, args.semilla, args.referencia)
    print(f"{len(casos)} casos en {args.salida} (casos.json)")


def _parametros_corpus(raiz: Path) -> dict[str, Any]:
    manifiesto = raiz / "manifiesto.json"
    if not manifiesto.is_file():
        return {"corpus": raiz.name}
    datos = json.loads(manifiesto.read_text("utf-8"))
    return {
        "corpus": raiz.name,
        "corpus_generador": datos["generador"],
        "corpus_semilla": datos["semilla"],
        "corpus_total": datos["total"],
    }


def _calibrar(args: argparse.Namespace) -> None:
    from idp_ml.evaluacion import forense
    from idp_ml.evaluacion.corpus import leer
    from idp_ml.evaluacion.seguimiento import corrida

    corpus = leer(args.corpus)
    # El forense no se entrena: calibra con entrenamiento y validación, y se evalúa en prueba.
    calibracion = forense.calibrar(
        forense.medir([e for e in corpus.ejemplos if e.particion in {"entrenamiento", "validacion"}]),
        args.fpr,
    )
    resultado = forense.evaluar(forense.medir(corpus.particion("prueba")), calibracion)
    with corrida("idp-forense", f"calibracion-fpr{args.fpr}", args.local) as c:
        c.parametros({**_parametros_corpus(args.corpus), "fpr_objetivo": args.fpr})
        c.json(forense.a_dict(calibracion), "calibracion.json")
        c.json(resultado, "evaluacion_prueba.json")
        c.metricas(
            {
                f"{grupo}.{k}": v
                for grupo, valores in resultado.items()
                for k, v in valores.items()
                if k != "n"
            }
        )
    print(json.dumps({"calibracion": forense.a_dict(calibracion), "prueba": resultado}, indent=2))


def _evaluar(args: argparse.Namespace) -> None:
    from idp_ml.evaluacion.corpus import leer
    from idp_ml.evaluacion.pipeline import ConfigEvaluacion, evaluar, informe
    from idp_ml.evaluacion.seguimiento import corrida

    config = ConfigEvaluacion(
        args.extractor, not args.sin_forense, args.ocr, args.particion, args.modelos, args.alucinacion
    )
    resultados = evaluar(config, leer(args.corpus))
    datos = informe(resultados)
    politica = "p3" if config.modelos else "p2" if config.forense else "p1"
    nombre = f"{config.extractor}-{politica}-{config.ocr}" + (
        f"-alucinacion{config.alucinacion}" if config.alucinacion else ""
    )
    with corrida("idp-evaluacion", nombre, args.local) as c:
        c.parametros({**_parametros_corpus(args.corpus), **vars(config)})
        c.json(datos, "informe.json")
        c.json([vars(r) for r in resultados], "resultados.json")
        c.metricas(datos["decision"])  # type: ignore[arg-type]
        c.metricas(datos["latencia"])  # type: ignore[arg-type]
        tecnicas: dict[str, dict[str, float]] = datos["porTecnica"]  # type: ignore[assignment]
        metricas = {f"tecnica.{t}.detectado": v["detectado"] for t, v in tecnicas.items()}
        alucinaciones: dict[str, dict[str, float]] = datos["alucinaciones"]  # type: ignore[assignment]
        metricas |= {f"alucinacion.{k}.senalada": v["senalada"] for k, v in alucinaciones.items()}
        c.metricas(metricas)
    print(json.dumps(datos, indent=2, ensure_ascii=False))


def _evaluar_ocr(args: argparse.Namespace) -> None:
    from idp_ml.evaluacion import ocr
    from idp_ml.evaluacion.corpus import leer
    from idp_ml.evaluacion.seguimiento import corrida

    lecturas = ocr.medir(leer(args.corpus).particion(args.particion))
    resumen = ocr.resumen(lecturas)
    with corrida("idp-ocr", f"tesseract-{args.particion}", args.local) as c:
        c.parametros({**_parametros_corpus(args.corpus), "ocr": "tesseract-5", "particion": args.particion})
        c.json(resumen, "resumen.json")
        c.metricas({f"{k}.{m}": v[m] for k, v in resumen.items() for m in ("cer", "wer")})
    print(json.dumps(resumen, indent=2))


def _entrenar_texto(args: argparse.Namespace) -> None:
    from idp_ml.evaluacion.corpus import leer
    from idp_ml.evaluacion.seguimiento import corrida
    from idp_ml.texto.flujo import ConfigFlujo, ejecutar

    config = ConfigFlujo(args.salida, args.base, args.epocas, args.copias, args.hilos, not args.sin_ocr)
    with corrida("idp-texto", f"{config.nombre_base}-e{config.epocas_efectivas}", args.local) as c:
        c.parametros({**_parametros_corpus(args.corpus), **config.parametros()})
        informe = ejecutar(config, leer(args.corpus), c)
    print(json.dumps(informe, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
