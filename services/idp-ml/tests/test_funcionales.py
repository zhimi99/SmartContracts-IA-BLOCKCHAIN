import json
from datetime import date
from pathlib import Path

from idp_ml.sintetico.funcionales import generar


def test_genera_los_30_casos_reproducibles(tmp_path: Path) -> None:
    casos = generar(tmp_path / "a", referencia=date(2026, 12, 9))
    assert [c.id for c in casos] == [f"F-{i:02d}" for i in range(1, 31)]
    assert all((tmp_path / "a" / c.archivo).stat().st_size > 1000 for c in casos)
    definicion = json.loads((tmp_path / "a" / "casos.json").read_text(encoding="utf-8"))
    assert definicion["referencia"] == "2026-12-09"
    otra = generar(tmp_path / "b", referencia=date(2026, 12, 9))
    for c in otra:
        assert (tmp_path / "a" / c.archivo).read_bytes() == (
            tmp_path / "b" / c.archivo
        ).read_bytes() or c.archivo.endswith(".pdf")
    f28 = next(c for c in casos if c.id == "F-28")
    assert f28.tipo == "CEDULA"
    f29 = next(c for c in casos if c.id == "F-29")
    assert f29.identificacion_declarada
