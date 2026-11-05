# ADR 0023: Clasificador de tipo y NER verificador en ONNX (política v3)

- Estado: Aceptada; el modelo base del afinado lo reemplaza la [ADR 0024](0024-beto-como-modelo-base.md) (BETO, porque RoBERTa-BNE ya no se puede descargar)
- Fecha: 2026-10-31
- Concreta: el clasificador y el NER previstos en la [ADR 0010](0010-stack-ia.md), sobre el corpus y la evaluación de la [ADR 0022](0022-corpus-sintetico-forense-y-mlflow.md)

## Contexto

Hasta la 0.10.0 la única defensa contra una alucinación del extractor (Claude o el VLM local) era el *anclaje OCR*: cada valor debe aparecer en el texto que leyó el OCR. Hay cinco fuerzas:

- **El anclaje no ve los valores intercambiados.** Si el extractor pone la fecha de fin en la de inicio, o la cédula del arrendador en la del arrendatario, ambos valores sí están impresos y el anclaje los acepta. En la evaluación con alucinaciones simuladas solo señala el 33 % de los intercambios.
- **Un archivo puede no ser del tipo declarado.** Una planilla subida como cédula llega al extractor con el esquema equivocado.
- **El servicio debe seguir siendo ligero y local.** Los documentos reales no salen del entorno privado (ADR 0005), así que los modelos de texto corren en CPU dentro del motor IDP, sin PyTorch.
- **No hay red hacia Hugging Face en el entorno de desarrollo de la sesión.** El modelo base en español (RoBERTa-BNE) no se puede descargar ahí; sí desde el CI.
- **Cada advertencia cuesta una revisión humana.** Un verificador con falsas alarmas manda documentos válidos al administrador.

## Decisión

1. **Dos modelos de texto independientes del extractor**, que leen el texto del OCR cuando su confianza es ≥ 0,5:
   - *clasificador de tipo* (5 tipos, clasificación de secuencia);
   - *NER verificador* (etiquetas BIO por cada campo del dominio, clasificación de tokens).
2. **ONNX Runtime en el servicio** (`infrastructure/modelos_texto.py`, extra `modelos`). Cada modelo es una carpeta con `modelo.onnx`, `tokenizer.json` y `modelo.json`; los textos largos se parten en ventanas solapadas. El NER une los trozos pegados de una misma palabra, que un tokenizador de subpalabras separa. Los puertos (`ClasificadorTipoPort`, `ReconocedorEntidadesPort`) y la comparación de lecturas (`domain/reglas/lectura.py`) están en el dominio, sin frameworks.
3. **Política v3** = v2 + dos advertencias:
   - el clasificador dice otro tipo con confianza ≥ 0,80;
   - el NER *contradice* un campo: lo encuentra con confianza ≥ 0,60, ninguna lectura (ni todas unidas) coincide con el valor extraído y alguna es un valor **completo** del tipo (fecha interpretable, cédula de 10 dígitos, RUC de 13, monto, nombre de dos palabras). Un trozo no prueba que el documento diga otra cosa.

   Que el NER no encuentre un campo no genera nada: ese caso ya lo cubre el anclaje. `modelVersion` termina en `/p3` (`qwen2.5vl:7b>claude-opus-5-5/p3` ocupa 31 de los 32 bytes). El caso de uso y el contenedor exigen que la v3 vaya con forense, OCR y ambos modelos.
4. **Entrenamiento reproducible** (`idp-ml entrenar-texto`, PyTorch 2.15 + Transformers 5.22, extra `entrenamiento`), con las etiquetas que da el generador (tramos `[inicio, fin, campo]` del texto impreso, generador 1.1.0) y 3 copias de cada texto con ruido de OCR que conservan los tramos:
   - `desde-cero`: tokenizador WordPiece con **un token por dígito** y un BERT de 2 capas y 128 dimensiones; unos 5 minutos por modelo en 4 CPU. Es el modelo de desarrollo y de las cifras de esta ADR;
   - afinado de `PlanTL-GOB-ES/roberta-base-bne` en el workflow manual «Entrenamiento de modelos de texto» del CI, que publica los modelos y el informe como artefacto.

   La evaluación usa los modelos ya exportados y los mismos adaptadores del servicio, y queda en MLflow (`idp-texto`).

## Resultados (corpus 1.1.0, partición de prueba, modelo desde cero)

| Medida | Valor |
| --- | --- |
| Clasificador sobre texto impreso / con ruido / Tesseract | 100 % / 100 % / 97,8 % (2 cédulas leídas como planilla) |
| NER, F1 por tramo exacto sobre texto impreso / con ruido | 0,87 / 0,61 |
| NER sobre Tesseract: campo encontrado / lectura que coincide | 94,9 % / 83,7 % |
| Falsa alarma por campo sobre Tesseract | 32,5 % → 3,3 % |

La falsa alarma bajó en tres pasos: unir los trozos pegados de una palabra y probar las lecturas unidas (32,5 % → 18,7 %), un token por dígito en el tokenizador (→ 14,0 %) y advertir solo ante un valor completo (→ 3,3 %).

De punta a punta (`idp-ml evaluar --ocr tesseract --alucinacion 0.3`, extractor de referencia, 19 documentos válidos alterados y 46 sin alterar):

| Política | Alucinaciones señaladas en el campo | Intercambios señalados | Válidos sin alterar aprobados | Fraudes detectados |
| --- | --- | --- | --- | --- |
| v2 (anclaje OCR + forense) | 73,7 % | 1 de 3 | 84,8 % | 76,9 % |
| v3, NER ≥ 0,60 | **94,7 %** | **3 de 3** | 78,3 % | 76,9 % |
| v3, NER ≥ 0,80 | 94,7 % | 3 de 3 | 71,7 % | 76,9 % |

Subir el umbral del NER empeora: quita trozos poco seguros que completaban la lectura correcta. Se queda en 0,60.

## Consecuencias

- La v3 señala casi todas las alucinaciones simuladas, incluidos los intercambios, a cambio de 3 documentos válidos más de 46 enviados a revisión humana (−6,5 puntos). El costo mayor sigue siendo el del OCR: sin OCR la v2 aprobaba el 96,9 % de los válidos.
- Las cifras salen de un modelo pequeño y de un corpus sintético con pocos casos alterados (19). Antes de activar la v3 en el piloto hay que afinar RoBERTa-BNE con el workflow, repetir esta evaluación con sus modelos y con documentos reales (solo con el modelo local), y fijar los umbrales con esos resultados.
- Los modelos no van en la imagen ni en git: se montan como volumen (`IDP_MODELOS_TEXTO`). Su versión lleva la huella de los pesos, y el número de política la regla con que se usaron.
- La API, el contrato EIP-712 y el oráculo no cambian. `IDP_MODELOS_TEXTO` vacío mantiene la v1 o la v2.
- Trabajo futuro: entrenar con un corpus más grande o con texto real anotado en Label Studio, y comparar el NER con el consenso de dos extractores (ADR 0012) como verificador.
