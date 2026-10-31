"""Genera los modelos ONNX diminutos de las pruebas de `idp.infrastructure.modelos_texto`.

No están entrenados: cada token del vocabulario tiene logits fijos, así que las pruebas saben qué
etiqueta sale para cada palabra. Requiere `onnx` y `tokenizers`; se ejecuta desde services/idp-ml:

    uv run python ../idp/tests/fixtures/modelos/generar.py
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper
from tokenizers import Tokenizer, models, pre_tokenizers, processors

AQUI = Path(__file__).parent
VOCABULARIO = ["[PAD]", "[UNK]", "[CLS]", "[SEP]", "CONTRATO", "JUAN", "PEREZ", "CI", "1710034065", "DE"]
ETIQUETAS_NER = ["O", "B-nombreCompleto", "I-nombreCompleto", "B-cedula", "I-cedula"]
ETIQUETAS_TIPO = ["CEDULA", "CONTRATO_ARRIENDO"]


def tokenizador() -> Tokenizer:
    tok = Tokenizer(models.WordLevel({t: i for i, t in enumerate(VOCABULARIO)}, unk_token="[UNK]"))
    tok.pre_tokenizer = pre_tokenizers.WhitespaceSplit()
    tok.post_processor = processors.TemplateProcessing(
        single="[CLS] $A [SEP]", special_tokens=[("[CLS]", 2), ("[SEP]", 3)]
    )
    return tok


def grafo(tabla: np.ndarray, promediar: bool) -> onnx.ModelProto:
    nodos = [
        helper.make_node("Gather", ["tabla", "input_ids"], ["por_token"]),
        helper.make_node("Cast", ["attention_mask"], ["mascara_f"], to=TensorProto.FLOAT),
        helper.make_node("Unsqueeze", ["mascara_f", "eje"], ["mascara_3d"]),
        helper.make_node("Mul", ["por_token", "mascara_3d"], ["enmascarado"]),
    ]
    if promediar:
        nodos.append(helper.make_node("ReduceMean", ["enmascarado", "eje_tokens"], ["logits"], keepdims=0))
        salida = helper.make_tensor_value_info("logits", TensorProto.FLOAT, ["lote", tabla.shape[1]])
    else:
        nodos.append(helper.make_node("Identity", ["enmascarado"], ["logits"]))
        salida = helper.make_tensor_value_info(
            "logits", TensorProto.FLOAT, ["lote", "tokens", tabla.shape[1]]
        )
    g = helper.make_graph(
        nodos,
        "prueba",
        [
            helper.make_tensor_value_info("input_ids", TensorProto.INT64, ["lote", "tokens"]),
            helper.make_tensor_value_info("attention_mask", TensorProto.INT64, ["lote", "tokens"]),
        ],
        [salida],
        initializer=[
            numpy_helper.from_array(tabla.astype(np.float32), "tabla"),
            numpy_helper.from_array(np.array([-1], dtype=np.int64), "eje"),
            numpy_helper.from_array(np.array([1], dtype=np.int64), "eje_tokens"),
        ],
    )
    modelo = helper.make_model(g, opset_imports=[helper.make_opsetid("", 18)])
    modelo.ir_version = 9
    onnx.checker.check_model(modelo)
    return modelo


def escribir(carpeta: Path, tarea: str, etiquetas: list[str], tabla: np.ndarray) -> None:
    carpeta.mkdir(parents=True, exist_ok=True)
    onnx.save(grafo(tabla, tarea == "clasificacion"), str(carpeta / "modelo.onnx"))
    tokenizador().save(str(carpeta / "tokenizer.json"))
    meta = {
        "tarea": tarea,
        "version": f"{tarea}-prueba",
        "etiquetas": etiquetas,
        "max_tokens": 8,
        "solapamiento": 2,
    }
    (carpeta / "modelo.json").write_text(json.dumps(meta, indent=2), "utf-8")


def main() -> None:
    ner = np.zeros((len(VOCABULARIO), len(ETIQUETAS_NER)))
    ner[:, 0] = 2.0  # todo es O salvo lo que se marca abajo
    for palabra, etiqueta in (("JUAN", 1), ("PEREZ", 2), ("1710034065", 3)):
        ner[VOCABULARIO.index(palabra)] = 0.0
        ner[VOCABULARIO.index(palabra), etiqueta] = 4.0
    escribir(AQUI / "ner", "ner", ETIQUETAS_NER, ner)

    tipo = np.zeros((len(VOCABULARIO), len(ETIQUETAS_TIPO)))
    tipo[:, 0] = 1.0  # cédula por defecto
    tipo[VOCABULARIO.index("CONTRATO")] = (0.0, 30.0)
    escribir(AQUI / "clasificador", "clasificacion", ETIQUETAS_TIPO, tipo)


if __name__ == "__main__":
    main()
