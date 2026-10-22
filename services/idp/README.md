# services/idp: Motor de procesamiento inteligente de documentos

Se implementa en OE2 ([ADR 0010](../../docs/adr/0010-stack-ia.md)). Python 3.12, FastAPI, gestionado con `uv`.

Pipeline:

1. Preprocesamiento con OpenCV: escala de grises, eliminación de ruido, binarización adaptativa, corrección de inclinación y perspectiva.
2. Texto: Docling para PDF nativos; PaddleOCR (PP-OCRv5) para imágenes y escaneos; Tesseract 5 como línea base comparativa.
3. Clasificación del tipo de documento con un Transformer en español afinado (PyTorch + Transformers v5, exportado a ONNX).
4. Extracción de campos con un VLM y salida estructurada validada por Pydantic, verificada por un NER afinado.
5. Reglas deterministas: dígito verificador de cédula y RUC, vigencia de fechas, coherencia de montos y nombres entre documentos.
6. Análisis forense de imagen (ELA, copy-move) y metadatos del PDF.
7. Decisión APROBADO / REVISION_HUMANA / RECHAZADO con score y hallazgos por campo, firmada con EIP-712.

El extractor se abstrae tras `ExtractorPort` para poder usar una API de LLM o un modelo local.
