"""Entrenamiento del clasificador de tipo y del NER con PyTorch y Transformers v5, y exportación a ONNX.

Dos puntos de partida:

- `desde-cero`: un tokenizador WordPiece entrenado con el corpus y un BERT pequeño (2 capas, 128
  dimensiones). Se entrena en minutos en CPU y sirve para las pruebas y el desarrollo sin red.
- un modelo de Hugging Face (en el CI, por defecto `dccuchile/bert-base-spanish-wwm-uncased`, BETO de la
  Universidad de Chile): se afina en el workflow «Entrenamiento de modelos de texto».

El resultado es la carpeta que carga `idp.infrastructure.modelos_texto` en el servicio: `modelo.onnx`,
`tokenizer.json` y `modelo.json`. Requiere el extra `entrenamiento`.
"""

from __future__ import annotations

import json
import random
import time
from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

import numpy as np
import torch
from tokenizers import Tokenizer, decoders, models, normalizers, pre_tokenizers, processors, trainers
from torch import nn

from idp_ml.texto.datos import ETIQUETAS_NER, TIPOS, TextoEtiquetado

Tarea = Literal["clasificacion", "ner"]
DESDE_CERO = "desde-cero"
_ESPECIALES = ["[PAD]", "[UNK]", "[CLS]", "[SEP]", "[MASK]"]


@dataclass(frozen=True)
class ConfigEntrenamiento:
    tarea: Tarea
    base: str = DESDE_CERO
    epocas: int = 6
    lote: int = 16
    tasa: float | None = None
    """Por defecto 5e-4 desde cero y 5e-5 al afinar un modelo preentrenado."""
    max_tokens: int = 256
    solapamiento: int = 64
    semilla: int = 20261031
    vocabulario: int = 4000

    @property
    def tasa_efectiva(self) -> float:
        return self.tasa if self.tasa is not None else (5e-4 if self.base == DESDE_CERO else 5e-5)


@dataclass
class Ventana:
    ids: list[int]
    etiquetas: list[int]
    """Por token en el NER (-100 en los tokens especiales); una sola, la del tipo, en la clasificación."""


def tokenizador(config: ConfigEntrenamiento, textos: Sequence[str]) -> Tokenizer:
    if config.base != DESDE_CERO:
        return tokenizador_preentrenado(config.base)
    tok = Tokenizer(models.WordPiece(unk_token="[UNK]"))
    tok.normalizer = normalizers.BertNormalizer(lowercase=True, strip_accents=True)
    # Cada dígito es un token: las cédulas, fechas y montos se leen igual sea cual sea su valor.
    tok.pre_tokenizer = pre_tokenizers.Sequence(
        [pre_tokenizers.BertPreTokenizer(), pre_tokenizers.Digits(individual_digits=True)]
    )
    entrenador = trainers.WordPieceTrainer(vocab_size=config.vocabulario, special_tokens=_ESPECIALES)
    tok.train_from_iterator(textos, entrenador)
    cls, sep = tok.token_to_id("[CLS]"), tok.token_to_id("[SEP]")
    tok.post_processor = processors.TemplateProcessing(
        single="[CLS] $A [SEP]", special_tokens=[("[CLS]", cls), ("[SEP]", sep)]
    )
    return tok


def tokenizador_preentrenado(base: str) -> Tokenizer:
    """El tokenizador rápido de un modelo de Hugging Face (o de una carpeta local con sus archivos).

    Usa `tokenizer.json` si el modelo lo publica. Si no, lo arma desde `vocab.json` y `merges.txt` como el BPE
    a nivel de bytes de RoBERTa. No pasa por `AutoTokenizer`, que en Transformers v5 puede pedir
    `sentencepiece` para convertir un tokenizador lento.
    """
    completo = _archivo_del_modelo(base, "tokenizer.json")
    if completo is not None:
        return Tokenizer.from_file(str(completo))
    vocabulario, fusiones = _archivo_del_modelo(base, "vocab.json"), _archivo_del_modelo(base, "merges.txt")
    if vocabulario is None or fusiones is None:
        raise ValueError(f"{base} no publica tokenizer.json ni vocab.json y merges.txt")
    tok = Tokenizer(models.BPE.from_file(str(vocabulario), str(fusiones)))
    tok.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False)
    tok.decoder = decoders.ByteLevel()
    especiales = ["<s>", "<pad>", "</s>", "<unk>", "<mask>"]
    tok.add_special_tokens([e for e in especiales if tok.token_to_id(e) is not None])
    cls, sep = tok.token_to_id("<s>"), tok.token_to_id("</s>")
    if cls is None or sep is None:
        raise ValueError(f"{base}: el vocabulario no tiene <s> y </s>")
    tok.post_processor = processors.RobertaProcessing(("</s>", sep), ("<s>", cls), trim_offsets=True)
    return tok


def _archivo_del_modelo(base: str, nombre: str) -> Path | None:
    carpeta = Path(base)
    if carpeta.is_dir():
        ruta = carpeta / nombre
        return ruta if ruta.is_file() else None
    from huggingface_hub import hf_hub_download
    from huggingface_hub.errors import EntryNotFoundError

    try:
        return Path(hf_hub_download(base, nombre))
    except EntryNotFoundError:
        return None


def ventanas(
    tok: Tokenizer, ejemplo: TextoEtiquetado, config: ConfigEntrenamiento, solo_primera: bool = False
) -> list[Ventana]:
    tok.no_padding()
    tok.enable_truncation(config.max_tokens, stride=config.solapamiento)
    codificado = tok.encode(ejemplo.texto)
    partes = [codificado] if solo_primera else [codificado, *codificado.overflowing]
    resultado = []
    for parte in partes:
        if config.tarea == "clasificacion":
            resultado.append(Ventana(list(parte.ids), [TIPOS.index(ejemplo.tipo)]))
        else:
            resultado.append(Ventana(list(parte.ids), _etiquetas_tokens(parte.offsets, ejemplo.entidades)))
    return resultado


def _etiquetas_tokens(
    offsets: Sequence[tuple[int, int]], entidades: Sequence[tuple[int, int, str]]
) -> list[int]:
    etiquetas = []
    for inicio, fin in offsets:
        if fin <= inicio:
            etiquetas.append(-100)
            continue
        etiqueta = "O"
        for a, b, campo in entidades:
            if a <= inicio and fin <= b:
                etiqueta = f"{'B' if inicio == a else 'I'}-{campo}"
                break
            if inicio < b and a < fin:  # el token cruza el borde del tramo
                etiqueta = f"{'B' if inicio <= a else 'I'}-{campo}"
                break
        etiquetas.append(ETIQUETAS_NER.index(etiqueta))
    # Un tramo cuyo primer token quedó como I (por ejemplo, empieza a mitad de un token) se corrige a B.
    for i, indice in enumerate(etiquetas):
        etiqueta = ETIQUETAS_NER[indice] if indice >= 0 else ""
        anterior = ETIQUETAS_NER[etiquetas[i - 1]] if i and etiquetas[i - 1] >= 0 else "O"
        if etiqueta.startswith("I-") and anterior[2:] != etiqueta[2:]:
            etiquetas[i] = ETIQUETAS_NER.index("B-" + etiqueta[2:])
    return etiquetas


def modelo(config: ConfigEntrenamiento, tok: Tokenizer) -> nn.Module:
    from transformers import (
        AutoModelForSequenceClassification,
        AutoModelForTokenClassification,
        BertConfig,
        BertForSequenceClassification,
        BertForTokenClassification,
    )

    etiquetas = TIPOS if config.tarea == "clasificacion" else ETIQUETAS_NER
    id2label = dict(enumerate(etiquetas))
    label2id = {e: i for i, e in id2label.items()}
    if config.base != DESDE_CERO:
        clase: Any = (
            AutoModelForSequenceClassification
            if config.tarea == "clasificacion"
            else AutoModelForTokenClassification
        )
        preentrenado: nn.Module = clase.from_pretrained(
            config.base, num_labels=len(etiquetas), id2label=id2label, label2id=label2id
        )
        return preentrenado
    # Transformers v5 tipa BertConfig sin los argumentos comunes (num_labels, id2label…).
    argumentos: dict[str, Any] = {
        "vocab_size": tok.get_vocab_size(),
        "hidden_size": 128,
        "num_hidden_layers": 2,
        "num_attention_heads": 2,
        "intermediate_size": 256,
        "max_position_embeddings": config.max_tokens + 2,
        "num_labels": len(etiquetas),
        "id2label": id2label,
        "label2id": label2id,
        "pad_token_id": tok.token_to_id("[PAD]"),
    }
    bert = BertConfig(**argumentos)
    clase_bert: Any = (
        BertForSequenceClassification if config.tarea == "clasificacion" else BertForTokenClassification
    )
    pequeno: nn.Module = clase_bert(bert)
    return pequeno


def _lotes(
    datos: list[Ventana], tamano: int, relleno: int, rng: random.Random, clasificacion: bool
) -> Iterator[dict[str, Any]]:
    orden = list(range(len(datos)))
    rng.shuffle(orden)
    for inicio in range(0, len(orden), tamano):
        lote = [datos[i] for i in orden[inicio : inicio + tamano]]
        largo = max(len(v.ids) for v in lote)
        ids = torch.full((len(lote), largo), relleno, dtype=torch.long)
        mascara = torch.zeros((len(lote), largo), dtype=torch.long)
        for fila, v in enumerate(lote):
            ids[fila, : len(v.ids)] = torch.tensor(v.ids)
            mascara[fila, : len(v.ids)] = 1
        if clasificacion:
            etiquetas = torch.tensor([v.etiquetas[0] for v in lote], dtype=torch.long)
        else:
            etiquetas = torch.full((len(lote), largo), -100, dtype=torch.long)
            for fila, v in enumerate(lote):
                etiquetas[fila, : len(v.etiquetas)] = torch.tensor(v.etiquetas)
        yield {"input_ids": ids, "attention_mask": mascara, "labels": etiquetas}


@dataclass
class Entrenado:
    config: ConfigEntrenamiento
    tokenizador: Tokenizer
    modelo: nn.Module
    perdidas: list[float]
    segundos: float


def entrenar(
    config: ConfigEntrenamiento, entrenamiento: list[TextoEtiquetado], hilos: int | None = None
) -> Entrenado:
    random.seed(config.semilla)
    np.random.seed(config.semilla)
    torch.manual_seed(config.semilla)
    if hilos:
        torch.set_num_threads(hilos)
    inicio = time.perf_counter()
    tok = tokenizador(config, [e.texto for e in entrenamiento])
    red = modelo(config, tok)
    datos = [v for e in entrenamiento for v in ventanas(tok, e, config)]
    configuracion: Any = red.config
    relleno = int(configuracion.pad_token_id or 0)
    optimizador = torch.optim.AdamW(red.parameters(), lr=config.tasa_efectiva, weight_decay=0.01)
    pasos = config.epocas * ((len(datos) + config.lote - 1) // config.lote)
    planificador = torch.optim.lr_scheduler.OneCycleLR(
        optimizador, max_lr=config.tasa_efectiva, total_steps=max(pasos, 1), pct_start=0.1
    )
    rng = random.Random(config.semilla)
    perdidas = []
    red.train()
    for _ in range(config.epocas):
        acumulada, n = 0.0, 0
        for lote in _lotes(datos, config.lote, relleno, rng, config.tarea == "clasificacion"):
            salida = red(**lote)
            salida.loss.backward()
            nn.utils.clip_grad_norm_(red.parameters(), 1.0)
            optimizador.step()
            planificador.step()
            optimizador.zero_grad()
            acumulada += salida.loss.item()
            n += 1
        perdidas.append(acumulada / max(n, 1))
    red.eval()
    return Entrenado(config, tok, red, perdidas, time.perf_counter() - inicio)


class _SoloLogits(nn.Module):
    def __init__(self, red: nn.Module) -> None:
        super().__init__()
        self.red = red

    def forward(self, input_ids: torch.Tensor, attention_mask: torch.Tensor) -> torch.Tensor:
        logits: torch.Tensor = self.red(input_ids=input_ids, attention_mask=attention_mask).logits
        return logits


def exportar(entrenado: Entrenado, carpeta: Path, version: str) -> Path:
    """Escribe `modelo.onnx`, `tokenizer.json` y `modelo.json` en `carpeta`."""
    config = entrenado.config
    carpeta.mkdir(parents=True, exist_ok=True)
    ejemplo = torch.ones((1, 16), dtype=torch.long)
    lote, tokens = torch.export.Dim("lote"), torch.export.Dim("tokens", max=config.max_tokens)
    torch.onnx.export(
        _SoloLogits(entrenado.modelo).eval(),
        (ejemplo, torch.ones_like(ejemplo)),
        str(carpeta / "modelo.onnx"),
        input_names=["input_ids", "attention_mask"],
        output_names=["logits"],
        dynamic_shapes={"input_ids": {0: lote, 1: tokens}, "attention_mask": {0: lote, 1: tokens}},
        dynamo=True,
        external_data=False,
        verbose=False,  # sin el progreso en stdout, que es donde `entrenar-texto` escribe su informe
    )
    tok = entrenado.tokenizador
    tok.no_padding()
    tok.no_truncation()
    tok.save(str(carpeta / "tokenizer.json"))
    meta = {
        "tarea": config.tarea,
        "version": version,
        "base": config.base,
        "etiquetas": list(TIPOS if config.tarea == "clasificacion" else ETIQUETAS_NER),
        "max_tokens": config.max_tokens,
        "solapamiento": config.solapamiento,
        "epocas": config.epocas,
        "semilla": config.semilla,
    }
    (carpeta / "modelo.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), "utf-8")
    return carpeta
