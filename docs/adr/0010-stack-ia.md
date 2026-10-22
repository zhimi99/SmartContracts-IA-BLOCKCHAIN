# ADR 0010: IA con PyTorch, PaddleOCR y VLM

- Estado: Aceptada
- Fecha: 2026-10-22

## Contexto

El anteproyecto propone TensorFlow/Keras y Tesseract. Hugging Face Transformers v5 es solo PyTorch y retiró el soporte de TensorFlow.

## Decisión

Pipeline en `services/idp` (FastAPI): OpenCV para preprocesamiento, PaddleOCR (PP-OCRv5) para OCR, Docling para PDF nativos, un VLM con salida estructurada validada por Pydantic para extracción, un clasificador y NER afinados con PyTorch + Transformers v5 (exportados a ONNX) y reglas deterministas. El extractor se abstrae en `ExtractorPort`. Tesseract se conserva como línea base comparativa.

## Consecuencias

- Estado del arte y comparativa medible para el capítulo de resultados.
- Si el VLM se consume por API, se requiere acuerdo de no retención de datos.
