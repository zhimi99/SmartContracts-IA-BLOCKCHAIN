# services/idp: Motor de procesamiento inteligente de documentos

Servicio interno (FastAPI, Python 3.12, `uv`) que valida los documentos de un expediente de arriendo y devuelve un resultado firmado con EIP-712 para el oráculo. Decisiones: [ADR 0010](../../docs/adr/0010-stack-ia.md) (stack de IA) y [ADR 0012](../../docs/adr/0012-extractor-dual.md) (extractor dual).

## Pipeline

```mermaid
flowchart LR
  a[Archivo<br/>PNG, JPEG, WebP, PDF] --> b[Preprocesamiento OpenCV<br/>perspectiva, inclinación,<br/>ruido, contraste]
  b --> c[OCR opcional<br/>PaddleOCR PP-OCRv5 / Tesseract]
  b --> d[Extractor<br/>Claude o VLM local<br/>salida estructurada]
  c -- texto de referencia --> d
  d --> e[Reglas deterministas<br/>cédula, RUC, vigencia,<br/>coherencia, anclaje OCR]
  c -- anclaje --> e
  e --> f[Política v1<br/>score y decisión]
  f --> g[Firma EIP-712]
```

1. **Preprocesamiento** (`infrastructure/preprocesamiento_opencv.py`): rasteriza hasta 5 páginas de PDF con pypdfium2, endereza la perspectiva de fotos, corrige la inclinación, elimina ruido y mejora el contraste (CLAHE). Conserva escala de grises porque los VLM y PaddleOCR rinden mejor así; la binarización adaptativa queda para Tesseract.
2. **OCR** (opcional, `IDP_OCR`): su texto se pasa al extractor como referencia y luego sirve para el *anclaje*: si un valor del modelo no aparece en el texto leído, se marca como posible alucinación.
3. **Extracción** detrás de `ExtractorPort`, con un esquema Pydantic por tipo de documento generado desde `domain/campos.py`.
4. **Reglas** (`domain/reglas/motor.py`): completitud, formato (módulo 10 de cédula, módulo 11 de RUC, fechas, montos), vigencia (cédula caducada, mayoría de edad, antigüedad de planillas, certificados y roles), coherencia con los datos declarados de la parte y anclaje OCR.
5. **Política** (`domain/politica.py`): `score = confianza media × 0,9^advertencias`. Cualquier `ERROR` rechaza (score ≤ 0,30). Sin errores, aprueba solo si no hay advertencias y el score es ≥ 0,85; si no, va a revisión humana. Un formato inválido leído con confianza < 0,80 se trata como posible mala lectura (advertencia), no como fraude.

## Estrategias de extracción (`IDP_EXTRACTOR`)

| Valor | Comportamiento | Cuándo usarlo |
| --- | --- | --- |
| `respaldo` (por defecto) | Modelo local; si falla o su confianza media es < 0,70, Claude | Producción: los datos salen solo en los casos difíciles |
| `consenso` | Ambos en paralelo; si coinciden, la confianza se combina; si difieren, el campo va a revisión | Máxima precisión y evaluación comparativa de la tesis |
| `claude` | Solo la API de Claude (`claude-opus-5-5`, visión, salida estructurada, pensamiento adaptativo) | Sin GPU local |
| `local` | Solo el VLM local vía Ollama (`qwen2.5vl:7b`) | Sin salida de datos |

El extractor de Claude activa el respaldo del lado del servidor (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`): si un clasificador de seguridad rechaza la solicitud, la API la reintenta en el modelo recomendado dentro de la misma llamada. Enviar documentos a la API requiere un acuerdo de no retención de datos (LOPDP).

## API interna

| Método | Ruta | Descripción |
| --- | --- | --- |
| `GET` | `/salud` | Estado, `modelVersion` y dirección del firmante |
| `POST` | `/v1/validaciones` | `multipart/form-data`: `tipo`, `archivo`, opcionales `nombreDeclarado`, `identificacionDeclarada` y `sal` (32 bytes en hex, ADR 0018). Requiere `Authorization: Bearer $IDP_TOKEN_SERVICIO` |

La respuesta sigue el esquema `Validacion` del [contrato público](../../packages/api-contract/openapi.yaml) y agrega `docHash`, `emitidoEn`, `firma` y `firmante`. Errores en `application/problem+json`: 401, 413, 415, 422 y 502. FastAPI publica el esquema completo en `/docs`. Este servicio no se expone fuera de la red privada: la API del módulo es la única que lo llama.

### Firma EIP-712

Dominio `{name: "GobernanzaIDP", version: "1", chainId}`. Tipo:

```
ResultadoValidacion(bytes32 docHash, uint8 tipo, uint16 score, bytes32 modelVersion, uint8 decision, uint64 emitidoEn)
```

- `docHash`: huella del documento, `SHA-256(sal ‖ SHA-256(archivo))` con la sal que envía la API (ADR 0018). Es lo que el oráculo atesta en EAS; sin la sal no se puede relacionar con el archivo (ADR 0005). Sin `sal`, solo en pruebas, es el SHA-256 del archivo.
- `tipo`: 1 CEDULA, 2 CONTRATO_ARRIENDO, 3 ROL_DE_PAGOS, 4 CERTIFICADO_PROPIEDAD, 5 PLANILLA_SERVICIOS.
- `score`: puntos básicos (0 a 10000). `decision`: 1 APROBADO, 2 REVISION_HUMANA, 3 RECHAZADO.
- `modelVersion`: `<extractor>/p<política>`, máximo 32 bytes (se valida al arrancar).

Estos códigos solo se amplían al final: reordenarlos invalidaría atestaciones emitidas.

## Desarrollo

```bash
cd services/idp
uv sync                       # núcleo + herramientas de desarrollo
uv sync --extra paddle        # PaddleOCR 3 (pesado; opcional)
uv run pytest --cov=idp       # 124 pruebas, cobertura ≥ 90 %
uv run ruff check src tests && uv run mypy src

# Servidor local (variables IDP_* en el .env de la raíz, ver .env.example)
uv run uvicorn idp.api.main:crear_app_desde_entorno --factory --reload
```

Modelo local: `ollama pull qwen2.5vl:7b` y `IDP_LOCAL_URL=http://localhost:11434`.

## Estructura

```
src/idp/
  domain/          modelos, puertos, campos por tipo, reglas y política (sin frameworks)
  application/     caso de uso ValidarDocumento y estrategias de extracción (respaldo, consenso)
  infrastructure/  OpenCV, PaddleOCR, Tesseract, Claude, Ollama, firma EIP-712
  api/             FastAPI y DTO
  contenedor.py    raíz de composición
```

## Siguientes pasos de OE2

- Conjunto de datos sintético de documentos ecuatorianos y anotación en Label Studio.
- Clasificador de tipo de documento y NER verificador afinados con PyTorch + Transformers v5, exportados a ONNX.
- Docling para PDF nativos (texto sin OCR).
- Análisis forense de imagen (ELA, copy-move) y metadatos del PDF.
- Evaluación comparativa en MLflow: Tesseract frente a PaddleOCR, y Claude frente al modelo local frente a consenso (precisión por campo, latencia, costo).
