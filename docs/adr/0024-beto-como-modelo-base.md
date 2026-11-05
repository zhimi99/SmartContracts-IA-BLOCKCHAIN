# ADR 0024: BETO como modelo base de los modelos de texto afinados

- Estado: Aceptada
- Fecha: 2026-11-05
- Reemplaza en parte: la [ADR 0023](0023-clasificador-y-ner-verificador.md), en el modelo que se afina en el CI (decisión 4) y en el trabajo pendiente antes del piloto

## Contexto

La ADR 0023 dejó el clasificador de tipo y el NER verificador entrenados desde cero, y previó afinar `PlanTL-GOB-ES/roberta-base-bne` en el workflow manual «Entrenamiento de modelos de texto» antes de activar la política v3 en el piloto. Hay cuatro fuerzas:

- **RoBERTa-BNE ya no se puede descargar.**
  - `PlanTL-GOB-ES/roberta-base-bne` quedó con solo `.gitattributes` y `README.md` (está deprecado y remite a BSC-LT).
  - `BSC-LT/roberta-base-bne` está deshabilitado: responde 401.
  - La primera corrida del workflow salió en verde en 5 s, porque el `| tee` ocultaba el error. La segunda falló al buscar el tokenizador.
- **El modelo desde cero se queda corto con el ruido del OCR.** Su F1 es 0,87 sobre texto impreso y 0,61 con ruido. Además, la v3 manda a revisión 3 de los 46 documentos válidos más que la v2.
- **El servicio corre en CPU y sin PyTorch.** El modelo base tiene que exportarse a ONNX y usar un tokenizador que `tokenizers` cargue sin `sentencepiece`.
- **Los datos reales no salen del entorno privado** (ADR 0005). El afinado se hace con el corpus sintético en el CI y el modelo se monta como volumen.

## Decisión

1. **El modelo base es BETO** (`dccuchile/bert-base-spanish-wwm-uncased`, BERT-base en español con *whole word masking*). Es la base por defecto del workflow «Entrenamiento de modelos de texto», con 3 épocas y 1 copia con ruido por texto, y tarda unos 62 minutos por modelo en un runner de 4 CPU.
   - Publica `tokenizer.json`, así que el servicio lo carga con `tokenizers`, sin `sentencepiece`.
   - Se exporta a ONNX con los mismos adaptadores que el modelo desde cero.
2. **El tokenizador de un modelo preentrenado se arma sin `AutoTokenizer`** (`tokenizador_preentrenado`). Lee el `tokenizer.json` del modelo o, si no lo hay, arma el BPE a nivel de bytes de RoBERTa con `vocab.json` y `merges.txt`. Así una base de estilo RoBERTa sigue sirviendo si vuelve a publicarse.
3. **La v3 del piloto usa los modelos afinados con BETO.** El modelo desde cero queda para el desarrollo sin red y para las pruebas.
4. **Los umbrales de la ADR 0023 no cambian** (0,80 para el tipo y 0,60 para el NER), y la regla de la v3 tampoco: solo advierte si alguna lectura es un valor completo.
5. **La comparación se repite con un workflow manual**, «Evaluación de modelos de texto». Recibe el `run_id` de una corrida de entrenamiento y, sobre el mismo corpus, compara tres configuraciones:
   - la v2;
   - la v3 con el modelo desde cero, entrenado en la misma corrida;
   - la v3 con el modelo afinado.

   La tabla queda en el resumen del job y los informes en un artefacto.

## Resultados

Corpus sintético 1.1.0 generado en el CI con la semilla por defecto (100 documentos por tipo), sobre la partición de prueba. Entrenamiento: corrida [41552791942](https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/actions/runs/41552791942). Evaluación: corrida [42123259763](https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/actions/runs/42123259763).

| Medida | Desde cero | BETO |
| --- | --- | --- |
| Clasificador sobre texto impreso / con ruido / Tesseract | 100 % / 100 % / 97,8 % | 100 % / 100 % / 97,8 % (las mismas 2 cédulas leídas como planilla) |
| NER, F1 por tramo exacto sobre texto impreso / con ruido | 0,87 / 0,61 | **1,00 / 0,97** |
| NER sobre Tesseract: campo encontrado / lectura que coincide | 94,9 % / 83,7 % | 96,3 % / 93,8 % |
| Falsa alarma por campo sobre Tesseract | 3,3 % | **0,4 %** (2 de 486, en `ingresoNeto` y `nombreCompleto`) |
| Tamaño de cada modelo ONNX | ~3,7 MB | ~420 MB |

De punta a punta (`idp-ml evaluar --ocr tesseract --alucinacion 0.3`, extractor de referencia, 19 documentos válidos alterados y 46 sin alterar):

| Política | Alucinaciones señaladas en el campo | Intercambios señalados | Válidos sin alterar aprobados | Fraudes detectados |
| --- | --- | --- | --- | --- |
| v2 (anclaje OCR + forense) | 73,7 % | 1 de 3 | 95,7 % | 69,2 % |
| v3 desde cero | 94,7 % | 3 de 3 | 80,4 % | 69,2 % |
| v3 con BETO | **100 %** | **3 de 3** | **95,7 %** | 69,2 % |

Con BETO, la v3 señala todas las alucinaciones simuladas sin mandar a revisión ningún documento válido más que la v2. Con el modelo desde cero se perdían 7 de 46.

Las tasas de decisión no son comparables con las de la ADR 0023 (allí la v2 aprobaba el 84,8 % de los válidos y detectaba el 76,9 % de los fraudes). Esta evaluación corrió en el runner del CI, con otra versión de Tesseract, y después del arreglo de la 0.12.0 que conserva el dígito verificador y quita los separadores de cédulas y RUC. No se aisló cuánto aporta cada cambio. Lo comparable son las tres filas de una misma corrida: mismo corpus, mismo OCR y misma semilla de alucinaciones.

## Alternativas consideradas

- **Otra copia de RoBERTa-BNE.** No hay una copia oficial disponible, y una copia de terceros no da garantías sobre la procedencia de los pesos.
- **Seguir solo con el modelo desde cero, más grande o con más datos.** Es barato, pero el problema es el ruido del OCR, y ahí un modelo preentrenado en español ya resuelve lo que faltaba.
- **Modelos multilingües (XLM-RoBERTa, mDeBERTa).** Son más grandes y usan `sentencepiece`. Con BETO las cifras ya llegan al techo de este corpus.

## Consecuencias

- La política v3 con BETO es la configuración recomendada para el piloto. Su costo en revisiones humanas en este corpus es nulo frente a la v2.
- **Imagen y despliegue.** Cada modelo pesa unos 420 MB y se monta como volumen con `IDP_MODELOS_TEXTO`. No va en la imagen ni en git.
  - Falta medir la latencia y la memoria del motor IDP con BETO en el equipo del piloto, porque en el CI no se aisló.
  - El modelo desde cero sigue disponible para equipos con poca memoria.
- **Riesgo de sobreajuste a las plantillas.** Un F1 de 1,00 sobre el texto impreso dice más del corpus sintético (plantillas y valores generados) que de los documentos reales. Antes de fijar los umbrales hay que repetir la evaluación con documentos reales del piloto, solo con el modelo local (ADR 0005).
- Pocos casos: con 19 documentos alterados y 13 fraudes, un documento mueve las tasas entre 5 y 8 puntos.
- Los fraudes visuales siguen dependiendo del forense (ADR 0022): los modelos de texto no los ven.
- La API, el contrato EIP-712, el oráculo y `modelVersion` (`…/p3`) no cambian. La versión de cada modelo lleva su base y la huella de sus pesos, por ejemplo `ner-bert-base-spanish-wwm-uncased-f56d5e431e`.
