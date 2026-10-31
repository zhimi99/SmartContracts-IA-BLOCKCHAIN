# ADR 0022: Corpus sintético, análisis forense calibrado y evaluación en MLflow

- Estado: Aceptada
- Fecha: 2026-10-31
- Concreta: el conjunto de datos, el forense y la evaluación comparativa previstos en la [ADR 0010](0010-stack-ia.md)

## Contexto

Hasta la 0.9.0 el motor IDP validaba con reglas deterministas sobre lo que leía el extractor, pero no había con qué medirlo ni con qué detectar un archivo editado. El capítulo de resultados de la tesis necesita cifras reproducibles, y hay cinco fuerzas:

- **No hay datos etiquetados.** Los documentos reales del piloto son pocos, tienen datos personales y no pueden salir del entorno privado (ADR 0005). Tampoco hay documentos fraudulentos reales.
- **Un documento auténtico puede estar editado.** Las reglas detectan un dígito verificador inválido o una cédula caducada, pero no un canon cambiado con un editor de imágenes si el valor nuevo es coherente.
- **El forense de imagen produce falsos positivos.** Cada documento auténtico marcado va a revisión humana: un detector sin calibrar satura al administrador.
- **La decisión firmada debe ser auditable.** Una atestación debe decir con qué reglas se decidió (ADR 0007).
- **No romper lo que funciona.** El contrato EIP-712, la API y el oráculo no deben cambiar, y el forense debe poder apagarse.

## Decisión

1. **Corpus sintético reproducible** (`services/idp-ml`, `idp-ml generar`):
   - cinco plantillas con datos ficticios válidos (cédula y RUC con dígito verificador, direcciones de BEMANI), dibujadas con Pillow guardando la caja y el campo de cada palabra;
   - la captura (digital, escaneo, foto) se resume en una homografía, de modo que las anotaciones y las ediciones se proyectan con la misma matriz;
   - fraudes visuales (texto editado, copia-movimiento, foto reemplazada; sobre la captura o antes de imprimir y escanear), semánticos y de suplantación, más documentos ilegibles;
   - salida con el formato acordado del dataset, anotaciones por palabra, tareas de Label Studio y un manifiesto con la semilla y las huellas de las fuentes. El corpus no va a git: se publica como zip con licencia CC BY 4.0.
2. **Análisis forense en el servicio** (`AnalizadorForensePort`, `infrastructure/forense/`, versión `f1`):
   - ELA sobre los píxeles de tinta del archivo original, con los JPEG incrustados en un PDF extraídos sin recomprimir;
   - metadatos: editor conocido en EXIF o `Producer`, y revisiones incrementales del PDF sin firma digital;
   - el estadístico de ELA se convierte en puntuación con una logística calibrada: 0,5 en el umbral que deja un **3 % de falsos positivos** en los documentos válidos de entrenamiento y validación.
3. **Política v2.** Cada indicio ≥ 0,5 es una *advertencia* sobre `documento`: lleva a revisión humana y nunca rechaza solo. La v2 es la v1 más esas advertencias, y el número de política va en `modelVersion` (`…/p2`), dentro de los 32 bytes. `IDP_FORENSE=false` por defecto mantiene la v1; el caso de uso exige que forense y v2 vayan juntos.
4. **Evaluación en MLflow** (`idp-ml calibrar-forense | evaluar | evaluar-ocr`): ejecuta el caso de uso `ValidarDocumento` real sobre la partición de prueba y registra parámetros, métricas y artefactos en MLflow (SQLite local o servidor). El extractor de *referencia* devuelve los valores etiquetados para aislar las reglas y el forense del error del extractor; los extractores reales se evalúan con el mismo comando.
5. **Técnicas descartadas, con sus cifras.** En el corpus v1, con el umbral de cada técnica al 3 % de falsos positivos:

   | Técnica | Detección de fraudes visuales | Falsos positivos en válidos | Resultado |
   | --- | --- | --- | --- |
   | ELA por píxel de tinta | 21 % | 3 % | Se mantiene |
   | Metadatos | 21 % | 0 % | Se mantiene |
   | Inconsistencia de ruido por bloques | 7 % | 4,6 % | Descartada: más falsos positivos que aciertos |
   | Copia-movimiento (ORB + RANSAC) | 0 % | 1,5 % | Descartada: el texto repetido del propio documento la confunde |

   Con las cuatro técnicas los falsos positivos combinados subían al 9 %. Los resultados de punta a punta están en [`docs/ia/README.md`](../ia/README.md).

## Consecuencias

- El capítulo de resultados tiene cifras reproducibles: la misma semilla regenera el corpus y cada corrida queda en MLflow con sus parámetros.
- Con el forense, los fraudes que llegan a revisión humana pasan del 52 % al 72 % con un costo de 3 % de documentos válidos enviados a revisión. Las ediciones hechas antes de imprimir y escanear siguen sin detectarse: son el límite conocido del forense de píxeles.
- Las cifras salen de un corpus sintético y pequeño (95 documentos de prueba). Hay que confirmarlas con los documentos reales del piloto, evaluados solo con el modelo local.
- La calibración depende del corpus: si cambian las plantillas o las capturas, se recalibra y se actualiza `CalibracionForense`, y la versión del analizador (`f1`) sube.
- La API, el oráculo y el contrato no cambian: un hallazgo forense es un hallazgo más, y `modelVersion` ya era texto libre de 32 bytes.
- Trabajo futuro: doble cuantización DCT y detectores profundos (CAT-Net, TruFor) para las ediciones lavadas, un juez VLM de inconsistencias visuales, y el clasificador y el NER de la ADR 0010.
