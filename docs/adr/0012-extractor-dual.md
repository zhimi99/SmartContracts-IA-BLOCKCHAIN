# ADR 0012: Extractor dual, API de LLM y modelo local

- Estado: Aceptada
- Fecha: 2026-10-22

## Contexto

ADR 0010 deja el extractor detrás de `ExtractorPort` sin elegir proveedor. Christian decidió usar ambos: una API de LLM y un modelo local. Hay tres fuerzas en tensión:

- **Precisión:** un modelo de frontera por API (Claude) lee mejor documentos degradados, fotos y sellos.
- **Privacidad (LOPDP):** cédulas, roles de pagos y certificados son datos personales; enviarlos fuera exige un acuerdo de no retención y minimizar los envíos.
- **Evaluación de la tesis:** el capítulo de resultados necesita comparar enfoques con métricas.

## Decisión

Dos adaptadores de `ExtractorPort` con el mismo esquema Pydantic y las mismas instrucciones:

- `ExtractorClaude`: `claude-opus-5-5` con visión, salida estructurada (`messages.parse`), pensamiento adaptativo con esfuerzo configurable y respaldo del lado del servidor (`fallbacks: "default"`) ante rechazos de los clasificadores de seguridad.
- `ExtractorLocal`: VLM servido por Ollama (`qwen2.5vl:7b` por defecto) con salida JSON por esquema.

Y dos estrategias que los combinan, seleccionables con `IDP_EXTRACTOR`:

- `respaldo` (por defecto): primero el modelo local; Claude solo si el local falla o su confianza media es < 0,70. Los datos salen de la infraestructura solo en los casos difíciles.
- `consenso`: ambos en paralelo. Si coinciden en un campo, la confianza se combina como `1 - (1 - a)(1 - b)`; si difieren, se conserva el valor más confiable con la menor confianza reducida a la mitad y el campo se marca con discrepancia, lo que lo envía a revisión humana.

Para reducir alucinaciones, sin importar el extractor, un valor que no aparece en el texto del OCR genera una advertencia (anclaje OCR).

## Alternativas

- **Solo API:** mejor precisión, pero todos los documentos salen y el costo crece con el volumen.
- **Solo local:** sin salida de datos, pero menor precisión en fotos de baja calidad y requiere GPU.
- **Pipeline OCR + NER sin VLM:** más explicable, pero frágil ante variaciones de formato; se conserva como verificador (ADR 0010).

## Consecuencias

- El `modelVersion` firmado identifica la estrategia (`qwen2.5vl:7b>claude-opus-5-5/p1`), de modo que cada atestación dice qué modelos validaron el documento.
- El modo `consenso` duplica costo y latencia; se usa para evaluación y para tipos de documento críticos.
- La confianza que declara un LLM no está calibrada; por eso la decisión combina confianza, reglas deterministas, anclaje OCR y discrepancias, y no depende solo del modelo.
- Usar la API de Claude requiere acuerdo de no retención de datos antes de procesar documentos reales.
