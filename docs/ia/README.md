# Resultados del motor IDP (OE2)

Cifras medidas con `services/idp-ml` sobre el corpus sintético v1 ([ADR 0022](../adr/0022-corpus-sintetico-forense-y-mlflow.md)). Cada tabla dice la orden que la reproduce, y cada corrida queda en MLflow con sus parámetros y artefactos.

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

## Límites y trabajo futuro

- **Tamaño y origen.** Son 95 documentos de prueba sintéticos: un fraude más o menos mueve la tasa 4 puntos. Las cifras deben confirmarse con los documentos reales del piloto, que solo se evalúan con el modelo local (ADR 0005).
- **Ediciones lavadas.** Editar el original y luego imprimirlo y escanearlo borra la huella de píxel. Para esos casos: doble cuantización DCT, detectores profundos (CAT-Net, TruFor) y un juez VLM de inconsistencias visuales.
- **Extractores reales.** Falta medir Claude, el modelo local y el consenso con el mismo corpus: exactitud por campo, latencia y costo.
- **Clasificador y NER** (ADR 0010): siguiente incremento.
