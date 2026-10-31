"""Clasificador de tipo y NER verificador exportados a ONNX (ADR 0023). Requiere el extra `modelos`.

Cada modelo es una carpeta con:

- `modelo.onnx`: entradas `input_ids` y `attention_mask` (int64, `[lote, tokens]`) y salida `logits`
  (`[lote, clases]` en el clasificador, `[lote, tokens, etiquetas]` en el NER);
- `tokenizer.json`: el tokenizador de Hugging Face `tokenizers`, con sus tokens especiales;
- `modelo.json`: `{"tarea": "clasificacion" | "ner", "version", "etiquetas", "max_tokens", "solapamiento"}`.

Los textos largos se parten en ventanas de `max_tokens` que se solapan en `solapamiento` tokens. El
clasificador promedia las probabilidades de las ventanas; el NER se queda, para cada token, con la
predicción más segura entre las ventanas que lo contienen y une tokens consecutivos del mismo campo: los
`I-` que siguen a la entidad abierta y también los `B-` pegados a ella (sin espacio en medio), porque un
tokenizador de subpalabras parte `2026-09-01` o `1648061750` en varios tokens y el modelo a veces marca un
trozo como inicio. Al cerrar, la entidad se extiende hasta los bordes de la palabra cuando termina o empieza
a mitad de una secuencia de letras o dígitos (un trozo final marcado `O`).
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
from numpy.typing import NDArray

from idp.domain.comprension import ClasificacionTipo, EntidadReconocida
from idp.domain.modelos import TipoDocumento


@dataclass(frozen=True)
class _Ventana:
    ids: list[int]
    offsets: list[tuple[int, int]]


class _ModeloOnnx:
    def __init__(self, carpeta: Path, tarea: str) -> None:
        import onnxruntime  # importación diferida: dependencia opcional
        from tokenizers import Tokenizer

        meta: dict[str, Any] = json.loads((carpeta / "modelo.json").read_text("utf-8"))
        if meta["tarea"] != tarea:
            raise ValueError(f"{carpeta} es un modelo de {meta['tarea']}, no de {tarea}")
        self.version: str = meta["version"]
        self.etiquetas: list[str] = meta["etiquetas"]
        self._tokenizador = Tokenizer.from_file(str(carpeta / "tokenizer.json"))
        self._tokenizador.no_padding()
        self._tokenizador.enable_truncation(int(meta["max_tokens"]), stride=int(meta["solapamiento"]))
        opciones = onnxruntime.SessionOptions()
        opciones.intra_op_num_threads = 1
        self._sesion = onnxruntime.InferenceSession(
            str(carpeta / "modelo.onnx"), opciones, providers=["CPUExecutionProvider"]
        )

    def ventanas(self, texto: str) -> list[_Ventana]:
        codificado = self._tokenizador.encode(texto)
        return [_Ventana(list(c.ids), list(c.offsets)) for c in [codificado, *codificado.overflowing]]

    def probabilidades(self, ventana: _Ventana) -> NDArray[np.float32]:
        ids = np.array([ventana.ids], dtype=np.int64)
        (logits,) = self._sesion.run(["logits"], {"input_ids": ids, "attention_mask": np.ones_like(ids)})
        x = np.asarray(logits, dtype=np.float32)[0]
        e = np.exp(x - x.max(axis=-1, keepdims=True))
        probabilidades: NDArray[np.float32] = e / e.sum(axis=-1, keepdims=True)
        return probabilidades


class ClasificadorTipoOnnx:
    def __init__(self, carpeta: Path) -> None:
        self._modelo = _ModeloOnnx(carpeta, "clasificacion")
        self._tipos = [TipoDocumento(e) for e in self._modelo.etiquetas]

    @property
    def version(self) -> str:
        return self._modelo.version

    def clasificar(self, texto: str) -> ClasificacionTipo:
        promedio = np.mean([self._modelo.probabilidades(v) for v in self._modelo.ventanas(texto)], axis=0)
        mejor = int(np.argmax(promedio))
        return ClasificacionTipo(self._tipos[mejor], round(float(promedio[mejor]), 4))


class ReconocedorEntidadesOnnx:
    def __init__(self, carpeta: Path) -> None:
        self._modelo = _ModeloOnnx(carpeta, "ner")

    @property
    def version(self) -> str:
        return self._modelo.version

    def reconocer(self, texto: str) -> tuple[EntidadReconocida, ...]:
        # Para cada token (por su tramo de caracteres), la predicción más segura entre las ventanas.
        mejores: dict[tuple[int, int], tuple[int, float]] = {}
        for ventana in self._modelo.ventanas(texto):
            probabilidades = self._modelo.probabilidades(ventana)
            for (inicio, fin), fila in zip(ventana.offsets, probabilidades, strict=True):
                if fin <= inicio:
                    continue  # tokens especiales
                etiqueta = int(np.argmax(fila))
                previa = mejores.get((inicio, fin))
                if previa is None or fila[etiqueta] > previa[1]:
                    mejores[(inicio, fin)] = (etiqueta, float(fila[etiqueta]))
        return tuple(self._unir(texto, sorted(mejores.items())))

    def _unir(
        self, texto: str, tokens: list[tuple[tuple[int, int], tuple[int, float]]]
    ) -> list[EntidadReconocida]:
        entidades: list[EntidadReconocida] = []
        abierta: tuple[str, int, int, list[float]] | None = None

        def cerrar() -> None:
            if abierta is not None:
                campo, inicio, fin, confianzas = abierta
                inicio, fin = _bordes_de_palabra(texto, inicio, fin)
                confianza = round(sum(confianzas) / len(confianzas), 4)
                entidades.append(EntidadReconocida(campo, texto[inicio:fin], min(confianza, 1.0)))

        for (inicio, fin), (indice, confianza) in tokens:
            etiqueta = self._modelo.etiquetas[indice]
            if etiqueta == "O":
                cerrar()
                abierta = None
                continue
            prefijo, campo = etiqueta.split("-", 1)
            sigue = abierta is not None and abierta[0] == campo and (prefijo == "I" or inicio <= abierta[2])
            if abierta is not None and sigue:
                abierta = (campo, abierta[1], max(fin, abierta[2]), [*abierta[3], confianza])
            else:
                cerrar()
                abierta = (campo, inicio, fin, [confianza])
        cerrar()
        return entidades


def _bordes_de_palabra(texto: str, inicio: int, fin: int) -> tuple[int, int]:
    """Extiende `[inicio, fin)` sobre las letras o dígitos pegados a sus extremos alfanuméricos."""
    while 0 < inicio < len(texto) and texto[inicio].isalnum() and texto[inicio - 1].isalnum():
        inicio -= 1
    while 0 < fin < len(texto) and texto[fin - 1].isalnum() and texto[fin].isalnum():
        fin += 1
    return inicio, fin
