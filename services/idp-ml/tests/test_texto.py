from __future__ import annotations

import json
import random
from pathlib import Path

import pytest
from idp.domain.modelos import TipoDocumento
from idp.infrastructure.modelos_texto import ClasificadorTipoOnnx, ReconocedorEntidadesOnnx

from idp_ml.evaluacion.corpus import leer
from idp_ml.evaluacion.metricas import Resultado, deteccion_alucinaciones
from idp_ml.evaluacion.pipeline import alucinar
from idp_ml.evaluacion.seguimiento import CorridaLocal
from idp_ml.sintetico.corpus import Muestra
from idp_ml.texto import evaluacion
from idp_ml.texto.datos import ETIQUETAS_NER, TextoEtiquetado, aumentar, con_ruido, desde_corpus
from idp_ml.texto.entrenamiento import (
    ConfigEntrenamiento,
    _etiquetas_tokens,
    entrenar,
    exportar,
    tokenizador_preentrenado,
)
from idp_ml.texto.flujo import ConfigFlujo, ejecutar


def _ejemplo() -> TextoEtiquetado:
    texto = "NOMBRE: PÉREZ LÓPEZ MARÍA\nCÉDULA 1710034065"
    return TextoEtiquetado(
        "a.jpg", "CEDULA", "prueba", texto, ((8, 25, "nombreCompleto"), (33, 43, "cedula"))
    )


def test_el_ruido_conserva_los_tramos() -> None:
    original = _ejemplo()
    assert [original.texto[a:b] for a, b, _ in original.entidades] == ["PÉREZ LÓPEZ MARÍA", "1710034065"]
    rng = random.Random(1)
    for _ in range(50):
        ruidoso = con_ruido(original, rng, 0.3)
        for a, b, campo in ruidoso.entidades:
            assert 0 <= a < b <= len(ruidoso.texto)
            assert campo in {"nombreCompleto", "cedula"}
    # Sin ruido de caracteres, cada tramo sigue siendo el mismo valor (como mucho, sin tildes).
    sin_tildes = str.maketrans("ÁÉÍÓÚ", "AEIOU")
    for _ in range(10):
        limpio = con_ruido(original, rng, 0.0)
        assert [limpio.texto[a:b].translate(sin_tildes) for a, b, _ in limpio.entidades] == [
            "PEREZ LOPEZ MARIA",
            "1710034065",
        ]
    assert len(aumentar([original], 3, 1)) == 4


def test_etiquetas_bio_por_token() -> None:
    offsets = [(0, 0), (0, 6), (8, 13), (14, 19), (20, 25), (33, 37), (37, 43), (0, 0)]
    etiquetas = [
        ETIQUETAS_NER[i] if i >= 0 else "-" for i in _etiquetas_tokens(offsets, _ejemplo().entidades)
    ]
    assert etiquetas == [
        "-",
        "O",
        "B-nombreCompleto",
        "I-nombreCompleto",
        "I-nombreCompleto",
        "B-cedula",
        "I-cedula",
        "-",
    ]


def test_tokenizador_estilo_roberta_desde_vocab_y_merges(tmp_path: Path) -> None:
    from tokenizers import Tokenizer, models, pre_tokenizers, trainers

    # Un BPE a nivel de bytes con solo vocab.json y merges.txt, como publica roberta-base-bne.
    bpe = Tokenizer(models.BPE())
    bpe.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False)
    entrenador = trainers.BpeTrainer(
        vocab_size=300,
        special_tokens=["<s>", "<pad>", "</s>", "<unk>", "<mask>"],
        initial_alphabet=pre_tokenizers.ByteLevel.alphabet(),
    )
    bpe.train_from_iterator(["CONTRATO DE ARRENDAMIENTO JUAN PEREZ CI 1710034065"] * 5, entrenador)
    bpe.model.save(str(tmp_path))
    assert sorted(f.name for f in tmp_path.iterdir()) == ["merges.txt", "vocab.json"]

    tok = tokenizador_preentrenado(str(tmp_path))
    texto = "JUAN PEREZ CI 1710034065"
    codificado = tok.encode(texto)
    assert codificado.tokens[0] == "<s>" and codificado.tokens[-1] == "</s>"
    tramos = [texto[a:b] for a, b in codificado.offsets if b > a]
    assert "".join(tramos).replace(" ", "") == texto.replace(" ", "")
    assert all(not t.startswith(" ") for t in tramos)  # trim_offsets: el espacio no entra en el tramo
    (tmp_path / "vacia").mkdir()
    with pytest.raises(ValueError, match=r"vocab\.json"):
        tokenizador_preentrenado(str(tmp_path / "vacia"))


def test_tramos_del_corpus(corpus_pequeno: tuple[Path, list[Muestra]]) -> None:
    raiz, _ = corpus_pequeno
    ejemplos = desde_corpus(leer(raiz))
    assert ejemplos and all(e.entidades for e in ejemplos)
    for ejemplo in ejemplos:
        for a, b, _campo in ejemplo.entidades:
            assert ejemplo.texto[a:b].strip() == ejemplo.texto[a:b]


@pytest.mark.parametrize("tarea", ["clasificacion", "ner"])
def test_entrenar_y_exportar_a_onnx(
    tarea: str, corpus_pequeno: tuple[Path, list[Muestra]], tmp_path: Path
) -> None:
    raiz, _ = corpus_pequeno
    ejemplos = desde_corpus(leer(raiz), "entrenamiento")
    config = ConfigEntrenamiento(tarea, epocas=1, max_tokens=64, solapamiento=16, vocabulario=400)  # type: ignore[arg-type]
    entrenado = entrenar(config, ejemplos, hilos=1)
    assert len(entrenado.perdidas) == 1
    carpeta = exportar(entrenado, tmp_path / tarea, "prueba")
    meta = json.loads((carpeta / "modelo.json").read_text("utf-8"))
    assert meta["tarea"] == tarea and meta["max_tokens"] == 64
    texto = ejemplos[0].texto
    if tarea == "clasificacion":
        assert ClasificadorTipoOnnx(carpeta).clasificar(texto).tipo in set(TipoDocumento)
    else:
        for entidad in ReconocedorEntidadesOnnx(carpeta).reconocer(texto):
            assert entidad.texto in texto


def test_flujo_completo_con_corrida_local(corpus_pequeno: tuple[Path, list[Muestra]], tmp_path: Path) -> None:
    raiz, _ = corpus_pequeno
    config = ConfigFlujo(tmp_path / "modelos", epocas=1, copias=0, hilos=1, con_ocr=False)
    corrida = CorridaLocal(tmp_path / "corrida")
    informe = ejecutar(config, leer(raiz), corrida)
    assert informe["clasificacion"]["version"].startswith("clasificador-desde-cero-")
    assert 0 <= informe["impreso"]["clasificacion"]["exactitud"] <= 1
    assert "global" in informe["impreso"]["ner"]
    assert "impreso.ner.f1" in corrida.registro["metricas"]
    assert (tmp_path / "modelos" / "ner" / "modelo.onnx").is_file()


class _Reconocedor:
    version = "fijo"

    def __init__(self, *entidades: tuple[str, str]) -> None:
        from idp.domain.comprension import EntidadReconocida

        self._entidades = tuple(EntidadReconocida(c, t, 0.9) for c, t in entidades)

    def reconocer(self, texto: str) -> tuple[object, ...]:
        return self._entidades


def test_metricas_de_ner_por_tramo() -> None:
    reconocedor = _Reconocedor(("nombreCompleto", "PÉREZ LÓPEZ MARÍA"), ("cedula", "999"))
    resultado = evaluacion.ner_por_tramo(reconocedor, [_ejemplo()])  # type: ignore[arg-type]
    assert resultado["global"] == {"precision": 0.5, "exhaustividad": 0.5, "f1": 0.5, "n": 2}
    assert resultado["nombreCompleto"]["f1"] == 1.0


def test_alucinar_cambia_un_campo_presente() -> None:
    rng = random.Random(3)
    clases = set()
    for _ in range(80):
        valores: dict[str, str | None] = {
            "nombreArrendador": "ANDRADE VERA LUIS",
            "cedulaArrendador": "0923456784",
            "nombreArrendatario": "PÉREZ LÓPEZ MARÍA",
            "cedulaArrendatario": "1710034065",
            "canonMensual": "450.00",
            "fechaInicio": "2027-02-01",
            "fechaFin": "2028-01-31",
            "direccionInmueble": "BEMANI MANZANA 12",
        }
        original = dict(valores)
        alterado = alucinar(TipoDocumento.CONTRATO_ARRIENDO, valores, rng)
        campo, clase = alterado.split(":")
        clases.add(clase)
        assert valores[campo] != original[campo]
    assert {"intercambio", "cedula", "fecha", "monto"} <= clases


def test_deteccion_de_alucinaciones() -> None:
    def resultado(alterado: str, hallazgos: tuple[str, ...], decision: str) -> Resultado:
        return Resultado("a", "CEDULA", "VALIDO", "", decision, {}, {}, hallazgos, 1.0, alterado)

    resultados = [
        resultado("cedula:cedula", ("ADVERTENCIA:cedula:El NER lee otro valor",), "REVISION_HUMANA"),
        resultado("fechaExpiracion:fecha", (), "APROBADO"),
        resultado("", (), "APROBADO"),
    ]
    datos = deteccion_alucinaciones(resultados)
    assert datos["todas"] == {"n": 2, "senalada": 0.5, "no_aprobada": 0.5}
    assert datos["fecha"]["senalada"] == 0.0
