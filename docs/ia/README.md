# Resultados del motor IDP (OE2)

Cifras medidas con `services/idp-ml` sobre el corpus sintético v1 ([ADR 0022](../adr/0022-corpus-sintetico-forense-y-mlflow.md) y [ADR 0023](../adr/0023-clasificador-y-ner-verificador.md)). Las secciones de forense, punta a punta y OCR usan el generador 1.0.0 (versión 0.10.0); la de modelos de texto, el 1.1.0, que añade los tramos de cada valor y cambia la maquetación de algunos párrafos. Cada tabla dice la orden que la reproduce, y cada corrida queda en MLflow con sus parámetros y artefactos.

## Corpus

`idp-ml generar --salida corpus-v1 --por-tipo 100` (generador 1.0.0, semilla 20261030, fecha de referencia 2026-11-15): 500 documentos, 100 por tipo.

| Etiqueta | Total | Prueba |
| --- | --- | --- |
| VALIDO | 340 | 65 |
| FRAUDE | 120 | 25 |
| ILEGIBLE | 40 | 5 |

Las particiones (60/20/20) se estratifican por etiqueta y por tipo. La calibración usa solo entrenamiento y validación; todo lo de este documento se mide en **prueba**, que la calibración no vio.

## Análisis forense

`idp-ml calibrar-forense --corpus corpus-v1 --fpr 0.03`. Umbral de ELA: 2,406 (escala 0,595), redondeado a 2,41 y 0,6 en `CalibracionForense`.

| Grupo (prueba) | n | ELA | Metadatos | Combinado |
| --- | --- | --- | --- | --- |
| Válidos (falsos positivos) | 65 | 3,1 % | 0 % | 3,1 % |
| Fraudes visuales sobre la captura | 14 | 21,4 % | 21,4 % | 42,9 % |
| Fraudes visuales lavados (editar, imprimir, escanear) | 4 | 0 % | 0 % | 0 % |
| Ilegibles | 5 | 0 % | 0 % | 0 % |

El forense solo mira el archivo: no ve los fraudes semánticos ni la suplantación, que son trabajo de las reglas.

## Caso de uso de punta a punta

`idp-ml evaluar --corpus corpus-v1 [--sin-forense]`: preprocesamiento, extractor, reglas, forense, política y firma EIP-712, con el extractor de *referencia* (devuelve los valores etiquetados). Así se mide lo que aportan las reglas y el forense, sin el error del extractor.

| Métrica (prueba) | Política v1 | Política v2 (forense) |
| --- | --- | --- |
| Fraudes detectados (no aprobados) | 52 % | **72 %** |
| Fraudes rechazados | 48 % | 48 % |
| Válidos aprobados | 100 % | 96,9 % |
| Válidos a revisión humana | 0 % | 3,1 % (2 de 65) |
| Ilegibles no aprobados | 100 % | 100 % |
| Latencia p50 / p95 | 0,96 s / 2,0 s | 0,99 s / 2,0 s |

Detección por técnica de fraude:

| Técnica | n | v1 | v2 |
| --- | --- | --- | --- |
| Semántico (dígito verificador, caducidad, menor de edad, plazo) | 7 | 100 % | 100 % |
| Texto editado sobre la captura | 11 | 45 % | **91 %** |
| Copia-movimiento | 2 | 50 % | 50 % |
| Foto reemplazada | 1 | 0 % | 0 % |
| Ediciones lavadas | 4 | 0 % | 0 % |

Matriz de decisión con forense (filas: etiqueta; columnas: decisión):

| | APROBADO | REVISION_HUMANA | RECHAZADO |
| --- | --- | --- | --- |
| VALIDO | 63 | 2 | 0 |
| FRAUDE | 7 | 6 | 12 |
| ILEGIBLE | 0 | 5 | 0 |

Lectura:

- El forense no rechaza: manda a revisión. Los 12 rechazos son los mismos en las dos políticas (reglas deterministas).
- Los 7 fraudes que se aprueban son ediciones lavadas, una foto reemplazada y una copia-movimiento: no rompen ninguna regla y no dejan huella de píxel que ELA distinga.
- Con el extractor de referencia la exactitud por campo es 100 % por construcción. La exactitud de Claude, del modelo local y del consenso se mide con `--extractor claude|local|consenso` cuando haya credenciales y GPU.

## OCR (línea base Tesseract)

`idp-ml evaluar-ocr --corpus corpus-v1`: Tesseract 5 (`spa`) contra el texto impreso, sin preprocesar, con el preprocesamiento OpenCV del servicio y con OpenCV binarizado. CER y WER medios en prueba:

| Grupo (prueba) | n | Sin preprocesar | OpenCV | OpenCV binarizado |
| --- | --- | --- | --- | --- |
| Todos | 95 | 15,7 % / 21,8 % | **12,5 % / 18,1 %** | 19,8 % / 28,4 % |
| Legibles | 90 | 11,2 % / 17,4 % | **8,3 % / 13,7 %** | 15,5 % / 24,4 % |
| Archivo digital | 24 | 5,4 % / 9,6 % | 5,6 % / 9,8 % | 6,3 % / 12,4 % |
| Escaneo | 47 | 9,7 % / 15,8 % | 9,5 % / 16,1 % | 17,0 % / 24,8 % |
| Foto de celular | 24 | 37,8 % / 45,7 % | **25,3 % / 30,3 %** | 38,8 % / 51,5 % |
| Cédula | 19 | 42,8 % / 49,7 % | **35,0 % / 41,4 %** | 54,2 % / 66,2 % |
| Contrato de arriendo | 19 | 10,8 % / 14,2 % | 6,5 % / 9,6 % | 10,1 % / 14,4 % |
| Rol de pagos | 19 | 8,5 % / 16,1 % | 8,4 % / 15,5 % | 16,0 % / 25,1 % |
| Certificado de propiedad | 19 | 8,4 % / 12,0 % | 5,4 % / 9,3 % | 6,0 % / 11,2 % |
| Planilla de servicios | 19 | 8,2 % / 16,8 % | 7,3 % / 14,7 % | 12,6 % / 25,2 % |
| Ilegibles | 5 | 97 % / 100 % | 89 % / 98 % | 98 % / 100 % |

Cada celda es CER / WER. Lectura:

- El preprocesamiento del servicio (perspectiva, inclinación, CLAHE, en grises) baja el CER de los legibles del 11,2 % al 8,3 %, y casi todo lo gana en las fotos (37,8 % → 25,3 %), que es donde corrige la perspectiva.
- La binarización adaptativa empeora a Tesseract en este corpus (fondos con gradiente y ruido): el servicio la deja apagada por defecto, y la decisión queda medida.
- La cédula es el peor caso: texto pequeño sobre fondo de seguridad y casi siempre fotografiada. Es la razón de usar un VLM como extractor y el OCR solo como anclaje.
- Para medir con 4 procesos en paralelo hay que fijar `OMP_THREAD_LIMIT=1`; sin eso, los hilos de OpenMP se ahogan entre sí y una página tarda minutos. El servicio además corta cada página a los 30 s.

## Técnicas evaluadas y descartadas

Con el umbral de cada técnica al 3 % de falsos positivos en entrenamiento y validación:

| Técnica | Fraudes visuales detectados | Falsos positivos en válidos |
| --- | --- | --- |
| Inconsistencia de ruido por bloques | 7 % | 4,6 % |
| Copia-movimiento (ORB + RANSAC) | 0 % | 1,5 % |
| ELA, metadatos, ruido y copia-movimiento juntos | — | 9,2 % |

Añadirlas triplicaba los válidos enviados a revisión (del 3,1 % al 9,2 %) a cambio de casi ningún fraude más, así que quedaron fuera del analizador `f1`. Son cifras del desarrollo del analizador, con la misma semilla y antes de un ajuste menor en la maquetación de los párrafos (la calibración de ELA no cambió).

## Modelos de texto: clasificador y NER verificador (0.11.0)

`idp-ml entrenar-texto --corpus corpus-v1 --salida modelos-v1` (generador 1.1.0, modelo desde cero: WordPiece con un token por dígito y BERT de 2 capas; 1100 ejemplos de entrenamiento con las copias con ruido; ~5 min por modelo en 4 CPU). Experimento `idp-texto`.

| Conjunto de prueba | Clasificador (exactitud) | NER (F1 por tramo exacto) |
| --- | --- | --- |
| Texto impreso | 100 % | 0,87 (P 0,83, R 0,92) |
| Impreso con ruido de OCR (5 %) | 100 % | 0,61 |
| Texto de Tesseract | 97,8 % (2 cédulas → planilla) | — |

Sobre el texto de Tesseract no hay tramos, así que el NER se mide como lo usa la regla de la política v3, campo por campo sobre los 486 valores etiquetados de los documentos legibles:

| Paso | Encontrado | Coincide | Falsa alarma |
| --- | --- | --- | --- |
| Primer entrenamiento, tokens de subpalabra sin unir | 95,7 % | 63,2 % | 32,5 % |
| Unir los trozos pegados y probar las lecturas unidas | 95,7 % | 77,0 % | 18,7 % |
| Un token por dígito en el tokenizador | 94,9 % | 80,9 % | 14,0 % |
| Advertir solo si alguna lectura es un valor completo | 94,9 % | 83,7 % | **3,3 %** |

*Falsa alarma*: el NER contradice un valor que es el correcto. Los errores del NER eran sobre todo trozos (`2026-09-` y `01`, `8061750` en lugar de `1648061750`, un nombre partido en dos), no lecturas de otro valor.

### Alucinaciones simuladas

`idp-ml evaluar --corpus corpus-v1 --ocr tesseract --alucinacion 0.3 [--modelos modelos-v1]`: el extractor de referencia cambia un campo en el 30 % de los documentos, intercambiando dos valores del mismo tipo (25 %) o inventando uno con formato válido (fecha desplazada, monto multiplicado, otro nombre, otra cédula). Se cuentan los 19 documentos válidos alterados; las tasas de decisión excluyen los alterados.

| Política | Señaladas en el campo alterado | Intercambios | Fechas | Válidos aprobados | Fraudes detectados |
| --- | --- | --- | --- | --- | --- |
| v2: anclaje OCR + forense | 73,7 % | 1/3 | 2/4 | 84,8 % | 76,9 % |
| v3, NER ≥ 0,60 | **94,7 %** | **3/3** | 3/4 | 78,3 % | 76,9 % |
| v3, NER ≥ 0,80 | 94,7 % | 3/3 | 3/4 | 71,7 % | 76,9 % |

- La v3 cubre lo que el anclaje no ve: un valor que sí está impreso, pero en otro campo.
- Cuesta 3 válidos más de 46 a revisión. El OCR ya cuesta más: sin OCR la v2 aprueba el 96,9 % de los válidos ([punta a punta](#caso-de-uso-de-punta-a-punta)), porque el anclaje no encuentra algunos nombres mal leídos.
- Subir el umbral del NER empeora: deja fuera trozos poco seguros que completaban la lectura correcta.
- Pocos casos (19 alterados): un documento mueve la tasa 5 puntos. Los documentos reales deben confirmar los umbrales.

## Modelos de texto afinados con BETO (0.12.1)

RoBERTa-BNE ya no se puede descargar, así que el workflow «Entrenamiento de modelos de texto» afina BETO (`dccuchile/bert-base-spanish-wwm-uncased`, 3 épocas, ~62 min por modelo en el CI). El workflow «Evaluación de modelos de texto» compara las tres políticas sobre el mismo corpus y con el mismo OCR. Detalle en la [ADR 0024](../adr/0024-beto-como-modelo-base.md).

| Medida | Desde cero | BETO |
| --- | --- | --- |
| NER, F1 sobre texto impreso / con ruido | 0,87 / 0,61 | 1,00 / 0,97 |
| NER sobre Tesseract: coincide / falsa alarma | 83,7 % / 3,3 % | 93,8 % / 0,4 % |
| Clasificador sobre Tesseract | 97,8 % | 97,8 % |

| Política (corrida del CI) | Alucinaciones señaladas | Intercambios | Válidos aprobados | Fraudes detectados |
| --- | --- | --- | --- | --- |
| v2 | 73,7 % | 1/3 | 95,7 % | 69,2 % |
| v3 desde cero | 94,7 % | 3/3 | 80,4 % | 69,2 % |
| v3 con BETO | **100 %** | **3/3** | **95,7 %** | 69,2 % |

- Con BETO, la v3 señala todas las alucinaciones simuladas y no envía a revisión ningún válido más que la v2.
- Las tasas de decisión de esta corrida no se comparan con las de la tabla anterior: corrió con el Tesseract del CI y con la lectura de cédulas de la 0.12.0. Solo se comparan las filas de una misma corrida.
- Un F1 de 1,00 sobre texto impreso refleja un corpus de plantillas. Hace falta confirmarlo con documentos reales.

## Límites y trabajo futuro

- **Tamaño y origen.** Son 95 documentos de prueba sintéticos: un fraude más o menos mueve la tasa 4 puntos. Las cifras deben confirmarse con los documentos reales del piloto, que solo se evalúan con el modelo local (ADR 0005).
- **Ediciones lavadas.** Editar el original y luego imprimirlo y escanearlo borra la huella de píxel. Para esos casos: doble cuantización DCT, detectores profundos (CAT-Net, TruFor) y un juez VLM de inconsistencias visuales.
- **Extractores reales.** Falta medir Claude, el modelo local y el consenso con el mismo corpus: exactitud por campo, latencia y costo.
- **Modelos de texto.** Medir la latencia y la memoria de BETO (~420 MB por modelo) en el equipo del piloto, entrenar con texto real anotado en Label Studio y repetir la evaluación de alucinaciones con los extractores reales.
