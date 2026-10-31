from __future__ import annotations

from pathlib import Path

import pytest

from idp_ml.sintetico.corpus import ConfigCorpus, Muestra, generar


@pytest.fixture(scope="session")
def corpus_pequeno(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, list[Muestra]]:
    """Corpus de 7 documentos por tipo (2 fraudes y 1 ilegible), generado una vez por sesión."""
    salida = tmp_path_factory.mktemp("corpus")
    return salida, generar(ConfigCorpus(salida, por_tipo=7, semilla=7))
