import cv2
import numpy as np
import pytest

from idp.domain.errores import DocumentoNoSoportado
from idp.infrastructure.preprocesamiento_opencv import (
    PreprocesadorOpenCV,
    corregir_perspectiva,
    estimar_inclinacion,
)


def _pagina_con_texto(ancho: int = 1200, alto: int = 800) -> np.ndarray:
    imagen = np.full((alto, ancho), 255, dtype=np.uint8)
    for i, linea in enumerate(
        ["REPUBLICA DEL ECUADOR", "CEDULA DE IDENTIDAD", "No. 171003406-5", "PEREZ LOPEZ"]
    ):
        cv2.putText(imagen, linea, (120, 200 + i * 110), cv2.FONT_HERSHEY_SIMPLEX, 2.0, 0, 5)
    return imagen


def _rotar(imagen: np.ndarray, grados: float) -> np.ndarray:
    alto, ancho = imagen.shape[:2]
    matriz = cv2.getRotationMatrix2D((ancho / 2, alto / 2), grados, 1.0)
    return cv2.warpAffine(imagen, matriz, (ancho, alto), borderValue=255)


def _png(imagen: np.ndarray) -> bytes:
    return cv2.imencode(".png", imagen)[1].tobytes()


@pytest.mark.parametrize("grados", [-7.0, -3.0, 4.0, 8.0])
def test_estima_la_inclinacion_del_texto(grados: float) -> None:
    assert estimar_inclinacion(_rotar(_pagina_con_texto(), grados)) == pytest.approx(grados, abs=0.7)


def test_endereza_una_pagina_inclinada() -> None:
    corregida = PreprocesadorOpenCV().procesar(_rotar(_pagina_con_texto(), 6.0))
    assert abs(estimar_inclinacion(corregida)) < 0.7


def test_pagina_recta_no_se_rota() -> None:
    assert estimar_inclinacion(_pagina_con_texto()) == pytest.approx(0.0, abs=0.3)


def test_corrige_la_perspectiva_de_una_foto() -> None:
    fondo = np.full((900, 1200), 40, dtype=np.uint8)
    esquinas = np.array([[180, 120], [1020, 80], [1080, 820], [140, 780]], dtype=np.int32)
    cv2.fillConvexPoly(fondo, esquinas, 235)
    enderezada = corregir_perspectiva(fondo)
    alto, ancho = enderezada.shape
    assert 0.7 < alto / ancho < 0.95
    assert enderezada.mean() > 200  # solo queda el documento, sin el fondo oscuro


def test_imagen_sin_documento_destacado_no_cambia() -> None:
    pagina = _pagina_con_texto()
    assert corregir_perspectiva(pagina).shape == pagina.shape


def test_prepara_una_imagen_png_y_limita_el_tamano() -> None:
    paginas = PreprocesadorOpenCV(lado_maximo=600).preparar(_png(_pagina_con_texto()), "image/png")
    assert len(paginas) == 1
    imagen = cv2.imdecode(np.frombuffer(paginas[0].contenido, np.uint8), cv2.IMREAD_UNCHANGED)
    assert max(imagen.shape) == 600
    assert imagen.ndim == 2


def test_binarizacion_para_tesseract() -> None:
    procesada = PreprocesadorOpenCV(binarizar=True).procesar(_pagina_con_texto())
    assert set(np.unique(procesada)) <= {0, 255}


def _pdf_en_blanco(paginas: int) -> bytes:
    """PDF mínimo válido con páginas A4 vacías, construido a mano para no depender de otra librería."""
    objetos = ["<< /Type /Catalog /Pages 2 0 R >>"]
    hijos = " ".join(f"{3 + i} 0 R" for i in range(paginas))
    objetos.append(f"<< /Type /Pages /Kids [{hijos}] /Count {paginas} >>")
    objetos += ["<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>"] * paginas
    cuerpo, offsets = b"%PDF-1.7\n", []
    for i, objeto in enumerate(objetos, start=1):
        offsets.append(len(cuerpo))
        cuerpo += f"{i} 0 obj\n{objeto}\nendobj\n".encode()
    xref = len(cuerpo)
    cuerpo += f"xref\n0 {len(objetos) + 1}\n0000000000 65535 f \n".encode()
    cuerpo += b"".join(f"{o:010d} 00000 n \n".encode() for o in offsets)
    cuerpo += f"trailer\n<< /Size {len(objetos) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode()
    return cuerpo


def test_rasteriza_pdf_respetando_el_maximo_de_paginas() -> None:
    paginas = PreprocesadorOpenCV(max_paginas=2).preparar(_pdf_en_blanco(3), "application/pdf")
    assert len(paginas) == 2
    assert all(p.media_type == "image/png" for p in paginas)


@pytest.mark.parametrize(
    ("contenido", "media_type"),
    [(b"no es imagen", "image/png"), (b"no es pdf", "application/pdf"), (b"x", "text/plain")],
)
def test_archivos_no_soportados(contenido: bytes, media_type: str) -> None:
    with pytest.raises(DocumentoNoSoportado):
        PreprocesadorOpenCV().preparar(contenido, media_type)
