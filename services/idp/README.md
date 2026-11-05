# services/idp: Motor de procesamiento inteligente de documentos

Servicio interno (FastAPI, Python 3.12, `uv`) que valida los documentos de un expediente de arriendo y devuelve un resultado firmado con EIP-712 para el oráculo. Decisiones: [ADR 0010](../../docs/adr/0010-stack-ia.md) (stack de IA), [ADR 0012](../../docs/adr/0012-extractor-dual.md) (extractor dual) , [ADR 0022](../../docs/adr/0022-corpus-sintetico-forense-y-mlflow.md) (análisis forense y evaluación) y [ADR 0023](../../docs/adr/0023-clasificador-y-ner-verificador.md) (clasificador y NER verificador). Resultados medidos: [`docs/ia/README.md`](../../docs/ia/README.md).

## Pipeline

```mermaid
flowchart LR
  a[Archivo<br/>PNG, JPEG, WebP, PDF] --> b[Preprocesamiento OpenCV<br/>perspectiva, inclinación,<br/>ruido, contraste]
  b --> c[OCR opcional<br/>PaddleOCR PP-OCRv5 / Tesseract]
  b --> d[Extractor<br/>Claude o VLM local<br/>salida estructurada]
  c -- texto de referencia --> d
  a --> h[Forense opcional<br/>ELA y metadatos]
  d --> e[Reglas deterministas<br/>cédula, RUC, vigencia,<br/>coherencia, anclaje OCR]
  c -- anclaje --> e
  h -- indicios --> e
  c -- texto --> m[Clasificador y NER opcionales<br/>ONNX Runtime]
  m -- tipo y entidades --> e
  e --> f[Política v1, v2 o v3<br/>score y decisión]
  f --> g[Firma EIP-712]
```

1. **Preprocesamiento** (`infrastructure/preprocesamiento_opencv.py`): rasteriza hasta 5 páginas de PDF con pypdfium2, endereza la perspectiva de fotos, corrige la inclinación, elimina ruido y mejora el contraste (CLAHE). Conserva escala de grises porque los VLM y PaddleOCR rinden mejor así. La binarización adaptativa existe (`binarizar=True`) pero queda apagada: con Tesseract sube el CER del 8,3 % al 15,5 % en el corpus sintético ([resultados](../../docs/ia/README.md#ocr-línea-base-tesseract)).
2. **OCR** (opcional, `IDP_OCR`): su texto se pasa al extractor como referencia y luego sirve para el *anclaje*: si un valor del modelo no aparece en el texto leído, se marca como posible alucinación.
3. **Extracción** detrás de `ExtractorPort`, con un esquema Pydantic por tipo de documento generado desde `domain/campos.py`.
4. **Forense** (opcional, `IDP_FORENSE=true`, `infrastructure/forense/`): analiza el archivo original, antes del preprocesamiento:
   - *Error Level Analysis* sobre los píxeles de tinta: un texto pegado en un JPEG no comparte el historial de compresión del resto. En los PDF se analizan los JPEG incrustados tal como están, sin rasterizar;
   - metadatos: EXIF `Software` o `Producer` de un editor conocido (0,9), y revisiones incrementales del PDF sin firma digital (0,6).

   El estadístico de ELA se calibra con el corpus sintético para un 3 % de falsos positivos (`CalibracionForense`). Cada indicio ≥ 0,5 es una **advertencia** sobre el campo `documento`: manda a revisión humana, nunca rechaza por sí solo.
5. **Modelos de texto** (opcionales, `IDP_MODELOS_TEXTO`, `infrastructure/modelos_texto.py`): leen el texto del OCR cuando su confianza es ≥ 0,5, de forma independiente del extractor:
   - un **clasificador de tipo** de documento: si dice otro tipo con confianza ≥ 0,80, advierte sobre `documento` (archivo equivocado o mal cargado);
   - un **NER verificador**: si encuentra un campo con confianza ≥ 0,60, ninguna de sus lecturas (ni todas unidas) coincide con el valor extraído y alguna es un valor completo del tipo (una fecha, una cédula de 10 dígitos, un nombre de dos palabras), advierte sobre ese campo. Fechas, períodos y montos se comparan normalizados, y nombres por palabras. Un trozo, como `2026-09-`, no basta para advertir. Detecta los valores intercambiados entre campos, que el anclaje OCR no ve porque ambos valores sí están impresos.

   Cada modelo es una carpeta con `modelo.onnx`, `tokenizer.json` y `modelo.json`, entrenada con `idp-ml entrenar-texto`. Los textos largos se parten en ventanas solapadas.
6. **Reglas** (`domain/reglas/motor.py`): completitud, formato (módulo 10 de cédula, módulo 11 de RUC, fechas, montos), vigencia (cédula caducada, mayoría de edad, antigüedad de planillas, certificados y roles), coherencia con los datos declarados de la parte, anclaje OCR, con la política v2 los indicios forenses y con la v3 el tipo y la verificación NER.
7. **Política** (`domain/politica.py`): `score = confianza media × 0,9^advertencias`. Cualquier `ERROR` rechaza (score ≤ 0,30). Sin errores, aprueba solo si no hay advertencias y el score es ≥ 0,85; si no, va a revisión humana. Un formato inválido leído con confianza < 0,80 se trata como posible mala lectura (advertencia), no como fraude. La **v2** es la v1 más las advertencias forenses y la **v3** es la v2 más las de los modelos de texto (exige forense, OCR y ambos modelos). El número de política va en `modelVersion` (`…/p1`, `…/p2` o `…/p3`), así que cada atestación dice con qué reglas se decidió.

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
uv sync --extra modelos       # ONNX Runtime y tokenizers para IDP_MODELOS_TEXTO
uv run pytest --cov=idp       # 200 pruebas, cobertura ≥ 90 %
uv run ruff check src tests && uv run mypy src

# Servidor local (variables IDP_* en el .env de la raíz, ver .env.example)
uv run uvicorn idp.api.main:crear_app_desde_entorno --factory --reload
```

Modelo local: `ollama pull qwen2.5vl:7b` y `IDP_LOCAL_URL=http://localhost:11434`.

Imagen de contenedor con extras: `docker build --build-arg EXTRAS="modelos tesseract" .` (el extra `tesseract` instala también `tesseract-ocr-spa`). Los modelos de texto no van en la imagen: se montan como volumen y se apuntan con `IDP_MODELOS_TEXTO=/modelos`, que debe contener `clasificador/` y `ner/`.

Las pruebas de los adaptadores ONNX usan modelos diminutos y deterministas en `tests/fixtures/modelos/`, que se regeneran desde `services/idp-ml` con `uv run python ../idp/tests/fixtures/modelos/generar.py`.

## Estructura

```
src/idp/
  domain/          modelos, puertos, campos por tipo, reglas y política (sin frameworks)
  application/     caso de uso ValidarDocumento y estrategias de extracción (respaldo, consenso)
  infrastructure/  OpenCV, PaddleOCR, Tesseract, Claude, Ollama, forense (ELA y metadatos), modelos ONNX, firma EIP-712
  api/             FastAPI y DTO
  contenedor.py    raíz de composición
```

## Siguientes pasos de OE2

Hecho en la 0.10.0: corpus sintético con anotaciones para Label Studio, análisis forense y evaluación en MLflow ([`services/idp-ml`](../idp-ml/README.md)). En la 0.11.0: clasificador de tipo y NER verificador con PyTorch + Transformers v5, exportados a ONNX (política v3). Pendiente:

- Medir la latencia y la memoria de los modelos afinados con BETO (ADR 0024) en el equipo del piloto y fijar los umbrales de la v3 con documentos reales.
- Docling para PDF nativos (texto sin OCR).
- Forense de segunda generación para las ediciones que sobreviven a imprimir y escanear: doble cuantización DCT y detectores profundos (CAT-Net, TruFor).
- Evaluación con documentos reales del piloto (solo con el modelo local) y comparación de Claude, el modelo local y el consenso.
