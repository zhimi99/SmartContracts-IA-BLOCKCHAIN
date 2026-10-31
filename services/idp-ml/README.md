# services/idp-ml: Corpus sintético y evaluación del motor IDP

Herramientas fuera de línea del OE2 (Python 3.12, `uv`): generan el corpus sintético de documentos ecuatorianos, calibran el análisis forense y evalúan el motor IDP de punta a punta, con cada corrida registrada en MLflow. Usa el paquete de `services/idp` tal cual (mismo dominio, mismas reglas, mismo forense), así que lo que se mide es lo que se despliega. Decisión: [ADR 0022](../../docs/adr/0022-corpus-sintetico-forense-y-mlflow.md). Resultados: [`docs/ia/README.md`](../../docs/ia/README.md).

## Corpus sintético

```bash
cd services/idp-ml
uv sync
uv run idp-ml generar --salida corpus-v1 --por-tipo 100     # 500 documentos, ~4 min
```

Formato acordado del dataset (`dataset/LEEME.md` en la carpeta compartida del proyecto): una carpeta y un CSV por tipo (`archivo, etiqueta, motivo, nombreDeclarado, identificacionDeclarada` y los campos del tipo), más `particion` (entrenamiento 60 %, validación 20 %, prueba 20 %, estratificada por etiqueta) y `tecnica`. Además:

| Archivo | Contenido |
| --- | --- |
| `anotaciones.jsonl` | Cada palabra con su caja en la imagen final y su campo, el texto impreso (referencia del CER), la captura y la edición aplicada |
| `label_studio/` | `config.xml` y `tareas.json` con preanotaciones de cada campo (JPEG y PNG) para revisarlas o anotar documentos reales |
| `manifiesto.json` | Versión del generador, semilla, proporciones, conteos por etiqueta y técnica, huellas SHA-256 de las fuentes y licencia |

La misma semilla y las mismas fuentes producen los mismos archivos byte a byte. Las fuentes se buscan en las carpetas de DejaVu y Liberation, o en `IDP_ML_FUENTES`.

**Qué simula:**

- Cinco plantillas (cédula, contrato de arriendo, rol de pagos, certificado de propiedad, planilla de servicios) con datos ficticios: cédulas y RUC con dígito verificador válido, direcciones y claves catastrales de BEMANI, montos en letras, varios estilos de fecha y de monto. Todas llevan la leyenda «DOCUMENTO SINTÉTICO SIN VALIDEZ LEGAL» y la cédula usa una silueta, nunca una foto.
- Captura: archivo digital, escaneo (inclinación, margen, ruido) o foto de celular (perspectiva, fondo de mesa, gradiente de luz, desenfoque), con su compresión JPEG. Un 8 % es ilegible.
- Fraudes (24 %):
  - visuales (55 %): texto editado (monto, fecha, cédula o nombre), copia-movimiento y foto reemplazada. Se aplican sobre la captura o, en el 15 %, antes de imprimir y escanear («lavado», casi sin huella de píxel). Parte de los archivos editados lleva el EXIF o el `Producer` de un editor, o una revisión incremental del PDF;
  - semánticos (30 %): dígito verificador inválido, cédula caducada, titular menor de edad, fin del contrato antes del inicio;
  - suplantación (15 %): documento auténtico presentado con los datos de otra persona.

**Privacidad.** El corpus sintético no contiene datos personales y se publica con licencia CC BY 4.0, pero no va a git (`.gitignore`): se comparte como zip en la carpeta del proyecto. Los documentos reales del piloto solo se evalúan con el modelo local y nunca salen de la carpeta privada (ADR 0005).

## Experimentos (MLflow)

```bash
uv run idp-ml calibrar-forense --corpus corpus-v1 --fpr 0.03     # experimento idp-forense
uv run idp-ml evaluar --corpus corpus-v1 [--sin-forense]          # experimento idp-evaluacion
uv run idp-ml evaluar --corpus corpus-v1 --extractor local --ocr tesseract
uv run idp-ml evaluar-ocr --corpus corpus-v1                      # experimento idp-ocr
uvx mlflow ui --backend-store-uri sqlite:///mlflow.db
```

- Las corridas se guardan en `mlflow.db` (SQLite, ignorado por git) o en el servidor de `MLFLOW_TRACKING_URI`. Con `--local <carpeta>` se escriben los mismos artefactos en JSON, sin MLflow.
- `calibrar-forense` fija el umbral de cada técnica en el cuantil de los documentos VÁLIDOS de entrenamiento y validación que deja la tasa de falsos positivos pedida, y evalúa en prueba. Los valores elegidos se copian a `CalibracionForense` en `services/idp`.
- `evaluar` corre el caso de uso `ValidarDocumento` completo (preprocesamiento, extractor, reglas, forense, política y firma) sobre una partición. El extractor `referencia` devuelve los valores etiquetados: aísla las reglas y el forense del error del extractor. Con `claude`, `local`, `respaldo` o `consenso` usa los extractores reales con las variables `IDP_*`.
- `evaluar-ocr` mide el CER y el WER de Tesseract contra el texto impreso, sin preprocesar, con OpenCV y con OpenCV binarizado.

Métricas: matriz etiqueta × decisión, fraude detectado (no aprobado sin revisión), válidos aprobados, ilegibles no aprobados, detección por técnica, exactitud por campo y latencia p50/p95.

## Desarrollo

```bash
uv run pytest --cov=idp_ml          # genera corpus pequeños; ~2 min
uv run ruff check src tests && uv run mypy src tests
```

```
src/idp_ml/
  sintetico/     identidades, formatos, lienzo, plantillas, capturas, fraudes, archivos, corpus, Label Studio
  evaluacion/    lectura del corpus, métricas, caso de uso, forense, OCR y registro en MLflow
  cli.py         idp-ml generar | calibrar-forense | evaluar | evaluar-ocr
```
