"""Métricas del clasificador y del NER con los modelos exportados, tal como los carga el servicio.

- Clasificación: exactitud y matriz de confusión.
- NER sobre texto con tramos conocidos (el impreso, con o sin ruido): precisión, exhaustividad y F1 por
  tramo exacto, global y por campo.
- Verificación sobre el texto real de Tesseract, que es lo que decide la regla de la política v3: para cada
  campo etiquetado, si el NER lo encuentra, si alguna lectura coincide con el valor y si la regla lo
  contradice (ninguna coincide y alguna es un valor completo): una **falsa alarma**, porque el valor
  etiquetado es el correcto.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from collections.abc import Mapping, Sequence

from idp.domain.campos import especificaciones
from idp.domain.modelos import TipoDocumento
from idp.domain.puertos import ClasificadorTipoPort, ReconocedorEntidadesPort
from idp.domain.reglas.lectura import coincide_alguna, contradice

from idp_ml.evaluacion.corpus import Ejemplo
from idp_ml.texto.datos import TextoEtiquetado


def clasificacion(
    clasificador: ClasificadorTipoPort, textos: Mapping[str, str], tipos: Mapping[str, str]
) -> dict[str, object]:
    """Exactitud del tipo predicho para cada archivo de `textos`."""
    confusion: Counter[tuple[str, str]] = Counter()
    for archivo, texto in textos.items():
        confusion[(tipos[archivo], clasificador.clasificar(texto).tipo.value)] += 1
    total = sum(confusion.values())
    aciertos = sum(n for (real, predicho), n in confusion.items() if real == predicho)
    return {
        "n": total,
        "exactitud": aciertos / total if total else float("nan"),
        "confusion": {f"{r}->{p}": n for (r, p), n in sorted(confusion.items()) if r != p},
    }


def ner_por_tramo(
    reconocedor: ReconocedorEntidadesPort, ejemplos: Sequence[TextoEtiquetado]
) -> dict[str, dict[str, float]]:
    """P, R y F1 por tramo exacto (mismo campo y mismo texto, sin espacios en los extremos)."""
    vp: Counter[str] = Counter()
    fp: Counter[str] = Counter()
    fn: Counter[str] = Counter()
    for ejemplo in ejemplos:
        esperados = Counter((c, ejemplo.texto[a:b].strip()) for a, b, c in ejemplo.entidades)
        predichos = Counter((e.campo, e.texto.strip()) for e in reconocedor.reconocer(ejemplo.texto))
        for campo, texto in esperados | predichos:
            comunes = min(esperados[(campo, texto)], predichos[(campo, texto)])
            vp[campo] += comunes
            fp[campo] += predichos[(campo, texto)] - comunes
            fn[campo] += esperados[(campo, texto)] - comunes

    def prf(v: int, f_p: int, f_n: int) -> dict[str, float]:
        precision = v / (v + f_p) if v + f_p else 0.0
        exhaustividad = v / (v + f_n) if v + f_n else 0.0
        f1 = 2 * precision * exhaustividad / (precision + exhaustividad) if precision + exhaustividad else 0.0
        return {"precision": precision, "exhaustividad": exhaustividad, "f1": f1, "n": v + f_n}

    resultado = {"global": prf(sum(vp.values()), sum(fp.values()), sum(fn.values()))}
    for campo in sorted(set(vp) | set(fn) | set(fp)):
        resultado[campo] = prf(vp[campo], fp[campo], fn[campo])
    return resultado


def verificacion(
    reconocedor: ReconocedorEntidadesPort,
    ejemplos: Sequence[Ejemplo],
    textos: Mapping[str, str],
    confianza_minima: float = 0.6,
) -> dict[str, dict[str, float]]:
    """Por campo: encontrado, coincide y falsa alarma, sobre los valores etiquetados (que son correctos)."""
    conteo: dict[str, Counter[str]] = defaultdict(Counter)
    for ejemplo in ejemplos:
        entidades = reconocedor.reconocer(textos[ejemplo.archivo])
        for spec in especificaciones(TipoDocumento(ejemplo.tipo)):
            valor = ejemplo.campos.get(spec.nombre)
            if not valor:
                continue
            propias = [e for e in entidades if e.campo == spec.nombre and e.confianza >= confianza_minima]
            acierto = bool(propias) and coincide_alguna(spec.tipo, valor, [e.texto for e in propias])
            alarma = contradice(spec.tipo, valor, [e.texto for e in propias])
            for clave in ("global", f"{ejemplo.tipo.value}.{spec.nombre}"):
                conteo[clave]["n"] += 1
                conteo[clave]["encontrado"] += bool(propias)
                conteo[clave]["coincide"] += acierto
                conteo[clave]["falsa_alarma"] += alarma
    return {
        clave: {
            "n": c["n"],
            "encontrado": c["encontrado"] / c["n"],
            "coincide": c["coincide"] / c["n"],
            "falsa_alarma": c["falsa_alarma"] / c["n"],
        }
        for clave, c in sorted(conteo.items())
    }
