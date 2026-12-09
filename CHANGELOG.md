# Registro de cambios

Todos los cambios relevantes del módulo de gobernanza se documentan en este archivo.

El formato sigue [Keep a Changelog 1.1.0](https://keepachangelog.com/es-ES/1.1.0/) y el proyecto usa [Versionado Semántico 2.0.0](https://semver.org/lang/es/). El proceso de publicación está en la [ADR 0013](docs/adr/0013-versionado-y-publicacion.md).

## [Sin publicar]

### Agregado

- **Pruebas funcionales F-01..F-30 con la pila completa** (sección 5.3.6 de la tesis): `uv run idp-ml funcionales --salida <carpeta>` genera 30 documentos sintéticos nuevos (semilla 20261209, fecha de referencia de hoy), cada uno con una variación controlada de imagen o una alteración conocida, y `infra/local/pruebas-funcionales.mjs --casos <carpeta>` los sube a la pila local (API, motor IDP con el modelo local, oráculo y Besu), mide el tiempo hasta el dictamen y la atestación, y deja `resultados.json`, `resultados.csv` y `resumen.md`.
- **Evidencia de la ejecución del 2026-12-09** en `docs/pruebas/funcionales-2026-12-09/`: 20 de 30 casos coinciden con lo esperado (11 aprobados, 8 a revisión, 11 rechazados); dictamen con mediana de 7,3 s y p95 de 14,0 s. Los desvíos (5 rechazos de documentos válidos degradados por lecturas erróneas del VLM, 2 fraudes aprobados y 3 envíos conservadores a revisión) quedan documentados.

## [0.20.0] - 2026-12-07

### Cambiado

- **Consola con identidad propia**: se quitan el logotipo y las menciones de Smartuz de la barra lateral, del ingreso, del título y del favicon. La consola usa un emblema propio del módulo (`Emblema.tsx`, `favicon.svg`).
- **Sin depósito ni vencimientos en la interfaz con el módulo de pagos apagado** ([ADR 0030](docs/adr/0030-cadena-como-registro-y-pagos-como-trabajo-futuro.md)). El módulo React recibe `pagosHabilitados` (apagado por omisión):
  - el detalle del contrato ya no muestra depósito, día de pago ni calendario;
  - el formulario de contrato y la publicación de inmuebles no piden depósito; envían cero y fijan los períodos desde el día de inicio;
  - la ficha del inmueble no muestra el depósito;
  - la consola de demostración quita los textos de pagos del ecosistema y del panel de evidencia.
- Panel de evidencia: la detección de fraude de punta a punta muestra el 72 % (18 de 25) de la partición de prueba, como la tesis, y deja el 69,2 % (9 de 13) como la corrida con alucinaciones simuladas. Los indicadores muestran sus denominadores.
- El nivel `MEDIO` del puntaje BEMANI se muestra como «Con condiciones», y las sugerencias proponen un garante, sin depósito adicional.

### Seguridad

- `filelock` 4.3.3 en el motor IDP y en el laboratorio `idp-ml`: corrige 30 avisos publicados desde la 0.19.0 (OSV-Scanner). El workflow «Seguridad» imprime ahora el informe también en el registro del job.

## [0.19.0] - 2026-12-04

### Cambiado

- **La cadena es solo el registro de los contratos aprobados** ([ADR 0030](docs/adr/0030-cadena-como-registro-y-pagos-como-trabajo-futuro.md)). El módulo de pagos (depósito en custodia, pagos del canon, mora, multas y liquidación) queda apagado por defecto y pasa a trabajo futuro. El código se conserva y se enciende con `PAGOS_HABILITADOS`, `ORACULO_PAGOS_HABILITADOS` y `API_PAGOS_HABILITADOS`:
  - contratos: `DeployGobernanza.s.sol` ya no despliega `GuaranteeToken` ni el rol `GUARANTEE_MINTER`, y el oráculo solo puede crear, firmar, activar y terminar arriendos. Sin token, el `LeaseManager` activa sin custodiar depósito, termina sin liquidar y revierte `recordPayment`, `markDelinquent` y `settleDebt` con `PaymentsDisabled`. Nueva consulta `paymentsEnabled()`;
  - oráculo: rechaza pagos, mora y multas con el motivo `PAGOS_DESHABILITADOS`;
  - API: `registrarPago` y `registrarPagoMulta` responden 409 (`pagos-deshabilitados`), la vigilancia de mora no corre y cada `Contrato` informa `pagosHabilitados`;
  - módulo React y consola: sin pagos, multas, deuda ni mora; la activación confirma la entrada en vigencia del contrato. El modo simulado vuelve a sembrar (`gobernanza.simulador.v5`) y se enciende con `VITE_PAGOS_HABILITADOS=true`;
  - pila local: la demo termina con el contrato activo on-chain y `red.sh verificar` comprueba el modo del `LeaseManager`.
- El hallazgo H-01 de la auditoría v0.13.0, corregido en la 0.15.0, no aplica con el módulo apagado: no hay depósito en custodia.

### Seguridad

- Dependencias con avisos publicados desde la 0.18.0: `react-router` 7.18.7 en la consola y el módulo React (GHSA-2rq8-3rm6-2w8f y GHSA-qhgm-jj2j-75wj), y por `overrides` `ws` ≥ 8.23.0 (vía viem), `cross-spawn` ≥ 7.1.0 y `effect` ≥ 3.22.1 (vía Prisma) y `minimatch` ≥ 11.0.8 (generador del SDK). En el motor IDP, `opentelemetry-api` 1.45.3 (GHSA-mf5v-w3w3-f6cg), y en el firmante de Vault, `go.opentelemetry.io/otel` 1.47.0 (GO-2026-6974).

### Corregido

- `pnpm-lock.yaml` vuelve a resolver `forge-std` por HTTPS; la 0.18.0 lo dejó por SSH y la instalación fallaba en CI.

### Añadido

- Pruebas del modo registro: 8 en Foundry (`LeaseManagerRegistro.t.sol`, 55 en total), el rechazo del oráculo, el flujo de la API sin pagos, el contrato sin pagos en el módulo React y el recorrido de punta a punta de la consola.

## [0.18.0] - 2026-11-14

### Añadido

- **Ver los documentos para verificarlos** ([ADR 0029](docs/adr/0029-visor-de-documentos.md)):
  - API: `GET /v1/documentos/{documentoId}/archivo` descifra el archivo original, comprueba su SHA-256 y lo entrega sin caché;
  - lo ven el administrador, el titular, el arrendador del expediente y el dueño del inmueble mientras la postulación siga enviada o aceptada. El auditor no ve archivos;
  - cada consulta queda en la bitácora como `documento.consultado`, con su motivo.
- Módulo React: botón «Ver documento» en el expediente y en la postulación, y el archivo dentro del diálogo «Resolver revisión humana», junto a la decisión del administrador. Los PDF se dibujan con pdf.js, así que también se ven en Chrome para Android.
- Consola web, modo simulado: guarda los archivos que se suben y muestra un espécimen PDF sintético para los documentos sembrados.

### Cambiado

- Consola publicada: la CSP admite URL `blob:` locales para mostrar el documento.

## [0.17.0] - 2026-11-12

### Añadido

- **Catálogo de arriendos y postulaciones** ([ADR 0028](docs/adr/0028-catalogo-postulaciones-y-puntaje-bemani.md)):
  - un dueño, una inmobiliaria o un encargado publica departamentos, casas o suites (`POST /v1/inmuebles`), los pausa y los vuelve a publicar;
  - los arrendatarios ven el catálogo con filtros por tipo, canon y habitaciones, y postulan con sus datos (`POST /v1/inmuebles/{id}/postulaciones`). La postulación abre el expediente donde suben su cédula y su rol de pagos, que valida la IA;
  - el arrendador ve la lista de postulantes de cada inmueble y decide (`POST /v1/postulaciones/{id}/decision`). Solo acepta con los documentos obligatorios verificados por la IA o por un administrador. Al aceptar, el inmueble queda reservado y las demás postulaciones se rechazan;
  - el postulante puede retirar su postulación (`POST /v1/postulaciones/{id}/retiro`).
- **Puntaje BEMANI `bemani-1`**: de 0 a 100, explicable, con cinco componentes (documentos, capacidad de pago, historial en BEMANI, confianza de la IA y ajuste al inmueble), un nivel y sugerencias para el arrendador. Es un apoyo a la decisión, no decide solo.
- Módulo React: pantallas de catálogo, ficha del inmueble, postulaciones, detalle con el puntaje y **verificación manual**, la cola del administrador con los documentos que la IA no confirmó.
- Consola web, modo simulado: siete inmuebles de cuatro arrendadores y cuatro postulaciones con desenlaces distintos. El simulador usa la misma función de puntaje que la API.

### Cambiado

- El nombre, el ingreso y el mensaje del postulante se guardan cifrados con la clave del expediente. El arrendador ve la relación canon/ingreso, no el ingreso.
- Consola web, modo simulado: un navegador con los datos anteriores vuelve a sembrar (`gobernanza.simulador.v4`).

## [0.16.0] - 2026-11-12

### Añadido

- Consola web publicada en línea, en modo simulado: <https://gobernanza-bemani.vercel.app>. Vercel la construye desde `main` en cada fusión, con la configuración de `apps/web/vercel.json` y cabeceras de seguridad ([ADR 0027](docs/adr/0027-consola-en-linea.md)).
- Consola web: `VITE_ENRUTADOR` elige entre rutas en la URL (`navegador`) y en memoria (`memoria`). Con rutas en la URL, cada pantalla de la demo tiene su enlace, y el QR de verificación pública abre la página de verificación.
- Consola web: la suite de punta a punta corre contra una consola ya publicada con `E2E_BASE_URL`.

### Cambiado

- Consola web, modo simulado:
  - el QR de un documento sembrado se verifica desde cualquier navegador o dispositivo, porque su huella ya no depende de un id aleatorio;
  - la pantalla de inicio ya no enlaza a Blockscout ni a Supabase Studio, y los hashes de transacción se muestran sin enlace al explorador;
  - un navegador con los datos anteriores vuelve a sembrar.

## [0.15.1] - 2026-11-12

### Añadido

- Consola web, modo simulado: datos de prueba con historial. Al entrar se siembran seis expedientes que cubren los desenlaces del flujo (arriendo terminado, en mora con multa, activo, aprobado y listo para contratar, en revisión humana y con una cédula rechazada por la IA), tres contratos con sus pagos y diez hitos en la bitácora con fechas pasadas. Ningún listado supera los diez registros. Un navegador con los datos anteriores vuelve a sembrar.

### Cambiado

- Consola web, modo simulado: al terminar un contrato, la deuda queda con el saldo de canon impago y multas que el depósito no cubrió, como en el `LeaseManager` ([ADR 0026](docs/adr/0026-calendario-on-chain-y-canon-impago.md)).

## [0.15.0] - 2026-11-12

### Cambiado

- `LeaseManager`:
  - `createLease(terms, schedule, attestationUids)` guarda el calendario de vencimientos y lo valida: uno por período, creciente y dentro del plazo, con hasta 600 períodos;
  - la firma EIP-712 `LeaseSignature` de las partes incluye el calendario (`uint64[] schedule`);
  - consultas nuevas `getSchedule` y `outstanding`.

  El oráculo y la API usan el ABI y la firma nuevos. Un `LeaseManager` ya desplegado se reemplaza con un despliegue nuevo.
- La API y el módulo React explican la nueva liquidación. En un contrato terminado, `deuda` es el saldo que el depósito no cubrió.
- Pruebas de los contratos: 47 (antes 35), con una invariante nueva sobre la liquidación. El oráculo suma una prueba de integración contra anvil del escenario de la auditoría.

### Corregido

- **Liquidación del depósito (hallazgo H-01 de la auditoría)**: al terminar un arriendo, el `LeaseManager` cobraba del depósito solo las multas, y el canon de los meses vencidos e impagos no se descontaba. Con tres meses sin pagar, el arrendatario recuperaba todo el depósito. Ahora `terminate` imputa ese canon a la deuda y emite `UnpaidRentCharged`. El arrendador recibe min(depósito, canon impago + multas), el resto vuelve al arrendatario y lo que el depósito no cubre queda como deuda ([ADR 0026](docs/adr/0026-calendario-on-chain-y-canon-impago.md)).
- **Fechas verificadas on-chain (hallazgo H-04)**: `recordPayment` y `markDelinquent` rechazan un `dueAt` distinto del calendario (`DueDateMismatch`), y `recordPayment` rechaza un `paidAt` futuro (`PaymentInFuture`).

## [0.14.0] - 2026-11-12

### Añadido

- Consola web: `VITE_DEMO=1` deja solo el modo simulado y las rutas en memoria, para publicar la demo como página estática.
- Consola web: página **Evidencia de la tesis** con los resultados medidos de OE2, OE3 y OE4 (cada cifra con su fuente y versión, y el 69,2 % de fraudes detectados como limitación reconocida) y la comprobación en vivo del encadenamiento de la bitácora. Con un rol que solo ve sus propias acciones, avisa que la cadena completa no se puede comprobar.
- Consola web: página **Así se monta en BEMANI**, una maqueta de plataforma anfitriona sin React Router (como BEMANI) que monta `@gobernanza/ui` con su propio `MemoryRouter` en una raíz de React aparte y traduce los roles `admin`, `block_president`, `resident`, `tenant` y `security` a roles de gobernanza.
- Guion de la demostración para la defensa, de 5 a 7 minutos, en `docs/demo/guion.md`.
- `@gobernanza/ui`: el README explica cómo montar el módulo en una plataforma sin React Router.

### Corregido

- **Privacidad en el módulo React**: al cambiar de usuario o de rol, la caché de consultas seguía mostrando datos del usuario anterior, por ejemplo los campos extraídos por la IA de un documento ajeno, aunque la API respondiera 403. Ahora cada sesión tiene su propia caché y las vistas se vuelven a montar.
- **Consultas sin fin**: la página del contrato ya no consulta el expediente en bucle. Un recurso «en curso» que no cambia se consulta cada 2 s durante 2 minutos, después cada 10 s, y se deja de consultar a los 10 minutos; volver a la pestaña o hacer una acción nueva lo reactiva.
- Consola web: un solo cliente de Supabase, creado al cargar el módulo (en desarrollo, StrictMode lo creaba dos veces dentro del hook). Los ids de los usuarios de prueba se leen con una llamada directa a Auth, sin un segundo `GoTrueClient`.
- El orden de los documentos con la misma fecha es fijo (por tipo). La prueba de punta a punta de la verificación pública fallaba a veces por ese orden.

## [0.13.0] - 2026-11-06

Frontend del ecosistema: un módulo React para montar en la plataforma BEMANI y una consola de demostración que lo usa con la pila local o con un simulador en el navegador (ADR 0025).

### Añadido

- **Módulo React montable `@gobernanza/ui`** (`packages/ui`). `<ModuloGobernanza>` se monta bajo `/gobernanza/*` con la URL de la API, el JWT de Supabase y el usuario con su rol. Trae:
  - la bandeja de expedientes con filtros y la creación de expedientes;
  - el detalle del expediente: partes, invitaciones, documentos agrupados por parte, subida multipart y el resultado de la IA (decisión, score, hallazgos y campos extraídos);
  - la revisión humana y la revocación del administrador, la atestación EAS con enlaces a Blockscout y el QR de verificación de cada documento atestado;
  - el contrato on-chain: generación, firmas EIP-712, confirmación del depósito, pagos, multas, solicitudes de las partes y terminación;
  - la verificación pública por huella sin sesión y la bitácora de auditoría con su cadena de hashes.

  Usa solo `@gobernanza/sdk`, con `Idempotency-Key` en cada `POST` y seguimiento de las operaciones asíncronas. Se adjunta al GitHub Release junto con el SDK.
- **Consola de demostración** (`apps/web`) con la marca de Smartuz:
  - ingreso con los usuarios de prueba de Supabase local y cambio de rol;
  - estado de la API, el IDP, el oráculo y Supabase, y un recorrido guiado del flujo;
  - un **modo simulado** que reproduce la API, la IA, el oráculo y la mora en el navegador, para mostrar el flujo sin infraestructura.

  `infra/local/local.sh preparar` genera su `.env.local`, y el proxy de Vite evita el CORS en desarrollo.
- **`GET /v1/expedientes`**: bandeja de expedientes con paginación por cursor, filtros por estado e inmueble y un resumen con las partes, los documentos por estado y el contrato. El administrador y el auditor ven todos; los demás, los que crearon y aquellos en que son parte.
- `Documento.parteId`, para agrupar los documentos por parte.
- CI: job «Frontend» con lint, tipos, pruebas de componentes con cobertura, build y el flujo de punta a punta por rol con Playwright.

### Corregido

- **Carrera al validar un documento**: el primer paso de `validar-documento` leía el documento sin bloquear el expediente. Si otro trabajo de la misma cola agotaba sus reintentos y lo rechazaba a la vez, el rechazo se pisaba con `PROCESANDO` después de emitir `documento.rechazado`. Ahora toma el mismo bloqueo que el rechazo y el registro del resultado.

## [0.12.1] - 2026-11-05

Modelos de texto afinados con BETO en el CI y comparación de punta a punta con el modelo desde cero (ADR 0024).

### Añadido

- **ADR 0024**: BETO como modelo base de los modelos de texto afinados. Con BETO, la v3 señala el 100 % de las alucinaciones simuladas (v2: 73,7 %; v3 desde cero: 94,7 %) y aprueba el 95,7 % de los válidos, igual que la v2 (v3 desde cero: 80,4 %). El NER sube de 0,61 a 0,97 de F1 con ruido y la falsa alarma por campo baja del 3,3 % al 0,4 %.
- **Workflow manual «Evaluación de modelos de texto»**: con los modelos afinados de una corrida de entrenamiento, compara sobre el mismo corpus la política v2 con la v3 desde cero y la v3 afinada, con alucinaciones simuladas, y deja la tabla en el resumen de la corrida.

### Cambiado

- El workflow «Entrenamiento de modelos de texto» afina por defecto BETO (`dccuchile/bert-base-spanish-wwm-uncased`). RoBERTa-BNE ya no se puede descargar: `PlanTL-GOB-ES/roberta-base-bne` quedó solo con su README y la copia de BSC-LT está deshabilitada. El workflow muestra los archivos del modelo base antes de entrenar.

### Corregido

- **Tokenizador de un modelo preentrenado**: `idp-ml entrenar-texto` ya no depende de `AutoTokenizer`, que en Transformers v5 puede pedir `sentencepiece`. Usa el `tokenizer.json` del modelo o, si no lo publica, arma el BPE a nivel de bytes de RoBERTa con `vocab.json` y `merges.txt`, y da un error claro si no hay ninguno.
- El workflow fallaba en verde: el `| tee` ocultaba el error del entrenamiento. Ahora corre con `pipefail`, acepta las copias con ruido como entrada (1 por defecto al afinar, con 3 épocas) y tiene un límite de 350 minutos.

## [0.12.0] - 2026-11-05

Pila local de punta a punta, validada en un PC con Windows 11, WSL2, Docker Desktop y una RTX 5060. Con el extractor local gratuito (Ollama `qwen2.5vl:7b`), los cuatro documentos de la demo se aprobaron y se atestaron en EAS, el contrato se activó on-chain y el primer pago quedó registrado.

### Añadido

- **Pila local de punta a punta** (`infra/local`) para probar el módulo en un equipo de desarrollo, en Windows con WSL2:
  - Supabase local (CLI 2.122.0) con Auth, Storage y un bucket privado, y usuarios de prueba por rol en `app_metadata.gobernanza_role`;
  - la API, el motor IDP (Tesseract, forense y ONNX), el oráculo, PostgreSQL y Redis en Compose, con el oráculo en la red Besu de `infra/besu`;
  - `local.sh preparar | iniciar | estado | registros | demo | detener`. `preparar` genera `.env.local` con secretos aleatorios, la cuenta del oráculo, las direcciones de los contratos, el firmante del IDP y la cuenta custodiada del administrador;
  - `cliente.mjs` (solo Node 22) con `salud`, `token`, `validar` (un documento directo al IDP) y `demo`, que recorre todo el flujo con el corpus sintético: expediente, validación con IA, atestación EAS, contrato, firmas, activación y pago.
  - Con el extractor local, `iniciar` y `demo` precargan el modelo de Ollama; la demo informa los falsos rechazos y sube otro documento del mismo tipo (`--reintentos`).
- `.gitattributes`: finales de línea LF también al clonar en Windows. Con CRLF, los scripts de bash fallan en WSL2 y en los contenedores.

### Corregido

- Motor IDP: `IDP_MODELOS_TEXTO=` vacío, como viene en `.env.example`, se leía como la carpeta actual. Con el forense y un OCR activos, eso activaba la política v3 y el servicio no arrancaba. Ahora vacío desactiva los modelos.
- Motor IDP: con `qwen2.5vl:7b`, las cédulas impresas como `NNNNNNNNN-N` se leían sin el dígito verificador (9 dígitos) y se rechazaban. La instrucción pedía «10 dígitos sin guiones». Ahora pide conservar el dígito que va tras el guion, y el extractor quita los separadores de cédulas y RUC. Se detectó en la prueba en un PC con Windows y una RTX 5060.
- README: el inicio rápido arrancaba la API sin cargar `.env`. Ahora apunta a la pila local.

## [0.11.0] - 2026-10-31

Segundo incremento de IA del OE2: un clasificador de tipo de documento y un NER que verifica, sobre el texto del OCR, los valores que devuelve el extractor.

### Añadido

- **Política de validación v3** (`IDP_MODELOS_TEXTO`, ADR 0023): la v2 más dos advertencias que llevan a revisión humana:
  - el clasificador lee otro tipo de documento con confianza ≥ 0,80;
  - el NER encuentra un campo con confianza ≥ 0,60, ninguna de sus lecturas coincide con el valor extraído (fechas, períodos y montos normalizados, nombres por palabras) y alguna es un valor completo del tipo, no un trozo. Detecta los valores intercambiados entre campos, que el anclaje OCR no ve.

  `modelVersion` termina en `/p3`. La v3 exige el forense, un OCR y ambos modelos.
- **Adaptadores ONNX** en el motor IDP (extra `modelos`: ONNX Runtime y `tokenizers`), con ventanas solapadas para textos largos. Las pruebas usan modelos diminutos y deterministas.
- **Entrenamiento de los modelos de texto** (`idp-ml entrenar-texto`, extra `entrenamiento`: PyTorch 2.15 y Transformers 5.22): desde cero (tokenizador WordPiece con un token por dígito y un BERT de 2 capas) o afinando un modelo de Hugging Face; aumento con ruido de OCR, exportación a ONNX y evaluación en MLflow (experimento `idp-texto`).
- **Workflow manual «Entrenamiento de modelos de texto»** que afina RoBERTa-BNE (`PlanTL-GOB-ES/roberta-base-bne`) y publica los modelos y el informe como artefacto.
- **Experimento de alucinaciones** (`idp-ml evaluar --alucinacion p`): el extractor de referencia cambia un campo en esa proporción de documentos y la métrica `alucinaciones` mide cuántos se señalan.
- La imagen del motor IDP acepta `--build-arg EXTRAS="modelos tesseract"`.

### Cambiado

- Generador del corpus 1.1.0: `anotaciones.jsonl` guarda los tramos `[inicio, fin, campo]` de cada valor en el texto impreso, y la puntuación ya no se separa de su palabra en ese texto.

## [0.10.0] - 2026-10-31

Primer incremento de IA del OE2: corpus sintético de documentos ecuatorianos, análisis forense del archivo y evaluación reproducible del motor IDP en MLflow.

### Añadido

- **Corpus sintético (`services/idp-ml`, `idp-ml generar`, ADR 0022)**:
  - cinco plantillas (cédula, contrato de arriendo, rol de pagos, certificado de propiedad y planilla de servicios) con datos ficticios válidos y la leyenda «documento sintético sin validez legal»;
  - capturas simuladas (archivo digital, escaneo y foto de celular) con una homografía que proyecta también las anotaciones;
  - fraudes visuales (texto editado, copia-movimiento y foto reemplazada, sobre la captura o antes de imprimir y escanear), semánticos y de suplantación, y documentos ilegibles;
  - salida con el formato acordado del dataset, más anotaciones por palabra, tareas de Label Studio con preanotaciones y un manifiesto reproducible. El corpus no va a git.
- **Análisis forense en el motor IDP** (`IDP_FORENSE=true`):
  - *Error Level Analysis* sobre la tinta del archivo original, incluidos los JPEG incrustados en los PDF;
  - metadatos: editor conocido en EXIF o `Producer`, y revisiones incrementales del PDF sin firma;
  - calibrado con el corpus para un 3 % de falsos positivos.
- **Política de validación v2**: la v1 más una advertencia por cada indicio forense, que manda el documento a revisión humana. `modelVersion` termina en `/p2`.
- **Evaluación en MLflow** (`idp-ml calibrar-forense | evaluar | evaluar-ocr`): el caso de uso real sobre la partición de prueba, con matriz de decisión, detección por técnica, exactitud por campo, latencia y CER/WER del OCR. Resultados en [`docs/ia/README.md`](docs/ia/README.md).
- **CI**: job «Corpus y evaluación IDP (Python)» con ruff, mypy estricto y pruebas con cobertura mínima del 80 %. OSV-Scanner revisa también `services/idp-ml/uv.lock`.

### Cambiado

- El contrato OpenAPI documenta `documento` como campo de un hallazgo que se refiere al archivo completo.
- El adaptador de Tesseract corta cada página a los 30 s y la trata como sin texto: con una captura muy ruidosa podía tardar varios minutos por página.

## [0.9.0] - 2026-10-30

Primer incremento de seguridad tras el OE4: la clave del oráculo sale del entorno y queda custodiada en HashiCorp Vault. KMS y HSM en la nube quedan documentados como trabajo futuro.

### Añadido

- **Plugin de Vault `firmante-eth` (`services/firmante-vault`, Go, ADR 0021)**. Vault Transit no ofrece secp256k1, así que el plugin cubre esa función:
  - genera o importa la clave del oráculo, la guarda cifrada por la barrera de Vault y nunca la devuelve;
  - firma solo transacciones legacy EIP-155 sin valor, en la cadena configurada, hacia los destinos permitidos (EAS y `LeaseManager`) y con topes de gas opcionales;
  - las firmas son idénticas byte a byte a las de viem (RFC 6979, S bajo).
- **Vault en Docker (`infra/vault`)**:
  - imagen `hashicorp/vault:2.2.1` con el plugin, registrado con su SHA-256;
  - políticas de privilegio mínimo: `oraculo` solo lee su dirección y firma, y `admin-oraculo` configura y crea claves pero no firma ni borra;
  - AppRole con tokens de 1 hora sin la política `default` y bitácora de auditoría;
  - `vault.sh` inicializa, abre, configura e importa la clave, y hay scripts `pnpm vault:*`.
- **Oráculo con `ORACULO_FIRMANTE=local|vault`**:
  - la cuenta en Vault es una cuenta de viem, así que `CuentaOraculo`, los ledgers y el dominio no cambian;
  - antes de difundir una transacción, el oráculo comprueba que Vault devolvió exactamente lo pedido, firmado por la cuenta esperada;
  - el token de AppRole se renueva al 80 % de su vida y se vuelve a pedir si Vault lo revoca;
  - `ORACULO_DIRECCION` impide arrancar con otra cuenta, y `/salud` incluye Vault.
- **Pruebas**:
  - del plugin, con vectores contra viem y el backend en memoria (92 % de cobertura);
  - del adaptador, con un Vault simulado (firma, verificación, renovación, revocación y errores);
  - de integración contra un Vault real: privilegio mínimo, rechazo de destinos y cadenas no permitidos, y atestación EAS de punta a punta firmada por Vault.
- **CI**: job «Firmante en Vault (Go)» con `gofmt`, `go vet`, pruebas con detector de carreras y cobertura mínima del 90 %, y la imagen de Vault. El job del oráculo levanta Vault con `vault.sh` y verifica que las firmas quedan en la auditoría.
- **Documentación**: ADR 0021 y [`docs/seguridad/firma-del-oraculo.md`](docs/seguridad/firma-del-oraculo.md), con el modelo de amenazas, la migración y la rotación de la clave, el paso a producción y el trabajo futuro con AWS KMS, Google Cloud KMS, Azure Managed HSM, HSM por PKCS#11 y varios firmantes.

### Cambiado

- `crearOraculo` es asíncrona: con Vault, lee la dirección del oráculo antes de crear los clientes.
- La configuración del oráculo agrupa la firma en `firma` (`local` o `vault`). Con `vault`, rechaza `ORACULO_CLAVE_PRIVADA` en el entorno.
- Seguridad: OSV-Scanner revisa también `services/firmante-vault/go.mod` y la imagen de Vault.

### Seguridad

- La clave privada del oráculo deja de estar en el entorno del proceso cuando se usa Vault. Un token filtrado caduca en una hora como máximo y no permite transferir fondos ni llamar otros contratos.
- `minimatch` 11.0.1 para `@redocly/openapi-core`, la dependencia de desarrollo del generador del SDK, con un *override* de pnpm: corrige GHSA-g3hv-75wg-m249, publicada el 2026-10-30.
- Firmar con Vault cuesta 5,5 ms en p50 y 6,6 ms en p95, frente a 0,44 ms y 0,68 ms con la clave local (500 firmas, mismo host, sin TLS).

## [0.8.0] - 2026-10-30

Sexto y último incremento del OE4: la API queda detrás de un API Gateway, y su rendimiento y su seguridad se miden con pruebas reproducibles.

### Añadido

- **API Gateway Traefik v3.7 (`infra/gateway`, ADR 0020)** delante de la API:
  - TLS 1.2 con ECDHE y AEAD, TLS 1.3, HSTS y redirección de HTTP a HTTPS;
  - solo publica `/v1/*` y `/salud`; el resto responde 404, y las métricas Prometheus quedan en un punto de entrada interno;
  - límites de peticiones por IP: general, rutas públicas, subidas de documentos y emisión de tokens OAuth (contra la adivinación de secretos), además de un límite de peticiones simultáneas;
  - cabeceras de seguridad OWASP (con `Cross-Origin-Resource-Policy`) y CORS para el frontend de la plataforma;
  - tamaños de cuerpo de 1 MiB, o 16 MiB al subir un documento, cortacircuitos y rechazo de caracteres codificados y cabeceras con alias;
  - proveedor de archivos sin socket de Docker y contenedor sin privilegios;
  - pila completa en Docker Compose: gateway, API, migraciones, PostgreSQL y Redis.
- **Pruebas de rendimiento con k6 (`pruebas/carga`)**: perfiles de humo, carga, estrés, picos y comparación con y sin gateway, sobre el flujo del alta de un arriendo y con SLO por operación.
- **Pruebas de seguridad (`pruebas/seguridad`)**:
  - comprobaciones del gateway con k6: transporte, cabeceras, superficie, CORS, tamaños, límites, JWT alterados, IDOR y roles;
  - configuración TLS con openssl;
  - DAST con OWASP ZAP guiado por `openapi.yaml`, con límites de escáner autorizado en el gateway durante el análisis.
- **CI**: el job «API Gateway y pruebas de seguridad» levanta la pila en cada PR y corre la prueba de humo, las pruebas de seguridad, TLS y ZAP.
- **Workflow «Seguridad»** en cada PR y cada semana: OSV-Scanner sobre los lockfiles y las imágenes de la API y el oráculo, Gitleaks sobre el historial y Slither sobre los contratos.
- **Workflow «Rendimiento»** bajo demanda para los perfiles largos, con los resultados como artefacto.
- Resultados medidos en [`docs/pruebas`](docs/pruebas/README.md) y ADR 0020.

### Cambiado

- Contrato público: cada operación documenta la respuesta 429 del gateway (`DemasiadasPeticiones`, con `Retry-After`), la descripción general menciona el 413 y el 503, y se añade el servidor del gateway local.
- SDK: `ErrorApi.reintentarEnSegundos` informa la espera de `Retry-After` en las respuestas 429 y 503.
- Arquitectura: el diagrama refleja que el JWT se verifica en la API y no en el gateway (ADR 0020).

### Seguridad

- `OracleAttesterResolver` solo acepta el rol ORACLE sin retardo de ejecución: antes ignoraba el retardo que devuelve `AccessManager.hasRole` (hallazgo de impacto medio de Slither). La nueva prueba `test_ResolverRechazaOraculoConRetardoDeEjecucion` lo cubre.
- Se quita `hardhat` 2.23, dependencia de `eas-contracts` que el módulo no usa, con un *override* de pnpm. Elimina 33 vulnerabilidades conocidas en 8 paquetes transitivos (OSV-Scanner).

## [0.7.0] - 2026-10-23

Quinto incremento del OE4: la API lleva el contrato de arriendo on-chain de punta a punta, y la plataforma la consume con un SDK tipado.

### Añadido

- **Contratos y pagos en la API (`apps/api`, OE4, ADR 0019)**:
  - `POST /v1/expedientes/{id}/contrato` genera el contrato con el calendario de pagos y pide al oráculo registrarlo on-chain con las atestaciones de ambas partes; si el oráculo lo rechaza, queda `BORRADOR` con el motivo y se puede generar otra vez;
  - cada parte firma los términos con su cuenta custodiada (EIP-712 `LeaseSignature`), y el administrador confirma el depósito para activarlo;
  - pagos mensuales, pagos de multas y terminación;
  - `GET /v1/contratos/{id}/pagos` lista los pagos con su estado, multa y transacción.
- **Solicitudes que aprueba el administrador**:
  - lo que pide una parte (pago, pago de multas o terminación) queda en `solicitudesPendientes` del contrato;
  - el administrador lo decide con `POST /v1/solicitudes/{id}/decision`;
  - una aprobación se firma con `DecisionArriendo` y va al oráculo, y un rechazo queda en la API.
- **Vigilancia de mora**: una tarea periódica (`API_VIGILANCIA_MORA_S`) pide `MARCAR_MORA` cuando termina el plazo de gracia del período pendiente, sin adelantarse a un pago que espera aprobación.
- **Estado on-chain en la API**:
  - el contrato refleja el estado, los períodos pagados y la deuda que informa el oráculo;
  - el expediente pasa a `CONTRATADO` y a `CERRADO`;
  - se notifican los webhooks `contrato.validado`, `contrato.firmado`, `contrato.activo`, `pago.registrado`, `contrato.en_mora` y `contrato.terminado`.
- **SDK TypeScript (`packages/sdk`)** para el frontend React + Vite y el backend Next.js de la plataforma:
  - cliente tipado generado desde `openapi.yaml` (openapi-typescript y openapi-fetch);
  - token de cuentas de servicio con caché, verificador de webhooks con Web Crypto y errores RFC 9457 como `ErrorApi`;
  - CI comprueba que los tipos coincidan con el contrato, y cada GitHub Release adjunta el paquete `gobernanza-sdk-X.Y.Z.tgz`.
- Variables `API_LEASE_MANAGER`, `API_EXPLORADOR_URL` y `API_VIGILANCIA_MORA_S` en `.env.example`.
- Migración aditiva `contratos_y_pagos` con las tablas `contrato` y `operacion_contrato`, y el índice único parcial que impide duplicar una operación vigente.
- ADR 0019 (contratos y pagos en la API, solicitudes, vigilancia de mora y SDK).
- Pruebas: la API pasa de 88 a 139 (89 unitarias y 50 de integración) y mantiene la cobertura del 96 % de sentencias y 89 % de ramas.
  - Las de integración recorren el contrato completo con un oráculo simulado que reproduce las reglas del `LeaseManager`.
  - Las unitarias comprueban los vectores EIP-712 compartidos con el oráculo.
  - El SDK suma 13 pruebas, con cobertura del 100 % de líneas.

### Cambiado

- Política v1: suma `diasGracia: 5` y `multaBps: 500` (multa del 5 % del canon por pago fuera de plazo).
- Contrato público:
  - `Contrato` informa `diaDePago`, `politicaVersion`, `calendario`, `motivoRechazo`, `solicitudesPendientes` y el `txHash` de cada firma;
  - `Pago` informa `vence`, `fechaPago` y `motivoRechazo`;
  - la terminación admite al arrendador, al arrendatario y al administrador;
  - los endpoints de contratos documentan sus respuestas 401, 403 y 404.
- `pnpm version:preparar` actualiza también la versión del SDK, y `version:verificar` comprueba que coincida con la del módulo.

## [0.6.0] - 2026-10-23

Cuarto incremento del OE4: la API de integración une la plataforma, el motor IDP y el oráculo para los documentos, de punta a punta.

### Añadido

- **API del módulo (`apps/api`, OE4)** con NestJS 12 sobre Fastify, Prisma 7 y BullMQ, en arquitectura hexagonal:
  - expedientes y partes, con la matriz de permisos de la gobernanza;
  - documentos que se guardan cifrados, se validan con el motor IDP y se atestan en EAS por el oráculo;
  - revisión humana y revocación con decisiones EIP-712 firmadas por la cuenta custodiada del administrador;
  - verificación pública por huella, bitácora encadenada por hash y webhooks firmados con HMAC-SHA256;
  - tokens de cuentas de servicio con *client credentials* (`POST /v1/oauth/token`) y salud (`GET /salud`).
- **Outbox transaccional**: cada cambio de estado deja en la misma transacción la bitácora y los mensajes, y un despachador los publica en las colas `api.validaciones`, `oraculo.atestaciones`, `api.eventos` y `api.webhooks`.
- **Validación desde el contrato**: los cuerpos se validan con los esquemas de `openapi.yaml` y los mensajes con el oráculo con los de `events/internos`, sin DTO duplicados.
- **`Idempotency-Key`** en todo `POST`: repetirla devuelve la respuesta guardada; con otra petición responde 422, y en curso, 409.
- **Cuentas custodiadas** derivadas con HKDF-SHA256 desde `API_SEMILLA_CUSTODIA`, **cifrado por sobre** con AES-256-GCM (clave por expediente envuelta con `API_CLAVE_MAESTRA`) y segundo factor opcional para el administrador (`API_EXIGIR_MFA_ADMIN`).
- Script `pnpm --filter @gobernanza/api cuenta:direccion <id>` para registrar a los administradores en `ORACULO_ADMINISTRADORES`.
- Imagen Docker de la API y job de CI con PostgreSQL y Redis.
- ADR 0017 (API de integración, outbox y validación desde el contrato) y ADR 0018 (custodia, cifrado y huella con sal).
- Pruebas: 55 unitarias y 33 de integración, con cobertura del 96 % de sentencias y 89 % de ramas. Las de integración recorren un expediente completo sobre PostgreSQL y Redis reales, con el IDP, Supabase Auth, el oráculo y la plataforma simulados, y validan cada respuesta contra el contrato.

### Cambiado

- **Huella con sal on-chain (ADR 0018)**: el IDP acepta el campo `sal` y firma `SHA-256(sal ‖ SHA-256(archivo))` como `docHash`. Con la copia de un documento ya no se puede saber si fue atestado. Sin `sal`, el IDP mantiene el comportamiento anterior.
- Contrato público:
  - nuevas rutas `POST /v1/oauth/token` y `GET /salud`;
  - `Parte` informa su `direccion` custodiada y `AgregarParte` acepta `nombreDeclarado` e `identificacionDeclarada`, que se guardan cifrados;
  - `Documento` informa `huella`, `motivoRechazo` y la `atestacion`;
  - todo `POST` idempotente documenta las respuestas 409 y 422, y los textos libres tienen longitud máxima.
- `.env.example` reemplaza `WEBHOOK_SIGNING_SECRET` (cada suscripción tiene ahora su propio secreto) por las variables `API_*` e `IDP_URL`.

## [0.5.0] - 2026-10-23

Tercer incremento del OE4: el oráculo opera los arriendos en el `LeaseManager`.

### Añadido

- **Operaciones del arriendo en el oráculo (OE4)**: el trabajo `operar-arriendo` ejecuta las siete funciones del `LeaseManager`:
  - crear el arriendo, con un calendario de vencimientos que el oráculo fija y del que toma el `dueAt` de pagos y mora;
  - registrar la firma EIP-712 `LeaseSignature` de cada parte;
  - activar, registrar pagos, registrar pagos de multas y terminar, solo con la decisión EIP-712 `DecisionArriendo` de un administrador de `ORACULO_ADMINISTRADORES`, atada a la operación, al arriendo y a sus parámetros;
  - marcar la mora del período pendiente.
- **Idempotencia por operación**:
  - cada `operacionId` se ejecuta una sola vez, con la transacción prefirmada y persistida antes de difundirse;
  - cada contrato tiene a lo sumo una transacción en vuelo, y la siguiente operación espera con un error transitorio (`OperacionEnCurso`);
  - un contrato tiene un solo arriendo, y un pago o una mora solo se registran para el período pendiente on-chain.
- El resultado `oraculo.resultado-operacion` informa el efecto de los eventos (firmante, período, multa, reparto del depósito) y el estado del arriendo en el bloque de la transacción.
- El mensaje de rechazo nombra el error del contrato cuando la simulación revierte, por ejemplo `InvalidStatus(7, 1)`.
- Contrato público:
  - `POST /v1/contratos/{contratoId}/activacion` y `POST /v1/contratos/{contratoId}/pagos-multa`;
  - el estado on-chain del contrato (períodos pagados y deuda);
  - los estados de pago `PENDIENTE_APROBACION` y `RECHAZADO`;
  - el webhook `contrato.validado`.
- Mensajes internos `oraculo.operar-arriendo` y `oraculo.resultado-operacion`, con ejemplos firmados por un administrador y por una parte.
- Migración `003_operaciones_arriendo.sql` del esquema `oraculo` y variable `ORACULO_LEASE_MANAGER`.
- ADR 0016 (operaciones del arriendo, decisiones firmadas y calendario fijado al crear).
- Pruebas: 134 unitarias y 27 de integración, con cobertura del 97 % de líneas. Las de integración recorren el ciclo de vida completo de un arriendo contra anvil: crear, dos firmas, activar, pago al día, mora, pago con multa, pago de la multa y terminar.

### Cambiado

- La regla 2 de gobernanza reconoce dos escrituras sin decisión de un administrador, ambas verificadas on-chain: la firma del contrato por las partes y la mora del calendario. La matriz de permisos incluye la activación y el pago de multas.
- El `dueAt` de pagos y mora ya no lo envía la API en cada operación: sale del calendario fijado al crear el arriendo.
- Las cuentas del oráculo para EAS y para el `LeaseManager` comparten un solo adaptador (`CuentaOraculo`), que simula, firma y difunde con el mismo nonce.

## [0.4.0] - 2026-10-23

Segundo incremento del OE4: revisión humana con firma del administrador y revocación de atestaciones.

### Añadido

- **Revisión humana en el oráculo (OE4)**:
  - un resultado en `REVISION_HUMANA` se atesta si trae la decisión `APROBADO` firmada con EIP-712 (`DecisionRevision`) por un administrador de `ORACULO_ADMINISTRADORES`;
  - la decisión queda atada al resultado exacto que firmó el IDP, por su digest EIP-712;
  - `ATESTADO` informa el `revisor`, y la bitácora del oráculo registra quién decidió.
- **Revocación de atestaciones (OE4)**:
  - el trabajo `revocar-atestacion` revoca en EAS por decisión firmada de un administrador (`RevocacionAtestacion`);
  - usa la misma transacción prefirmada e idempotente que la atestación;
  - los estados nuevos son REVOCANDO y REVOCADA, y la API recibe `REVOCADO` o `REVOCACION_RECHAZADA`.
- Contrato público: `POST /v1/documentos/{documentoId}/revocacion`, el estado de documento `REVOCADO` y el webhook `documento.revocado`.
- Mensaje interno `oraculo.revocar-atestacion` y ejemplos con firmas reales del administrador.
- Migración `002_revision_y_revocacion.sql` del esquema `oraculo`.
- ADR 0015 (decisiones firmadas del administrador y revocación).
- Pruebas: 75 unitarias y 19 de integración contra anvil, PostgreSQL y Redis, con cobertura del 96 % de líneas.

### Cambiado

- Un rechazo del oráculo que no dejó nada en la cadena ya no es definitivo: la siguiente solicitud del mismo documento se evalúa otra vez (modifica la ADR 0014).
- Un resultado en revisión humana sin decisión se rechaza con `REVISION_SIN_DECISION`, en lugar de `DECISION_NO_APROBADA`.
- El identificador de los trabajos de rechazo en `api.resultados-oraculo` incluye el motivo, para que un rechazo posterior por otra causa también llegue a la API.
- La matriz de permisos incluye la revocación de atestaciones.

## [0.3.0] - 2026-10-23

Primer incremento del OE4: oráculo que certifica en EAS los documentos aprobados por el motor IDP.

### Añadido

- **Oráculo de atestaciones (OE4)** en `apps/oracle`, con TypeScript 7, viem, BullMQ y PostgreSQL, en arquitectura hexagonal:
  - consume `oraculo.atestaciones`, verifica la firma EIP-712 del motor IDP y aplica la política (solo `APROBADO`, firmantes autorizados, antigüedad máxima y receptor válido);
  - atesta en EAS con vigencia por tipo de documento (365 días para la cédula y el contrato, 90 para el resto);
  - una sola atestación por documento ante reintentos, caídas o mensajes repetidos: estado en el esquema `oraculo` de PostgreSQL y transacción prefirmada que se difunde de nuevo en lugar de firmarse otra vez;
  - bitácora de auditoría de solo inserción y resultado publicado en `api.resultados-oraculo`;
  - endpoint `GET /salud`, cierre ordenado e imagen Docker;
  - 34 pruebas unitarias y 12 de integración de punta a punta contra anvil, PostgreSQL y Redis, con cobertura del 94 % de líneas.
- Mensajes internos versionados con JSON Schema en `packages/api-contract/events/internos`: `oraculo.atestar-documento` y `oraculo.resultado-atestacion`.
- Vector de prueba EIP-712 compartido entre el motor IDP (Python) y el oráculo (TypeScript).
- ADR 0014 (oráculo idempotente con transacción prefirmada).
- Job de CI "Oráculo (TypeScript)" con PostgreSQL, Redis y anvil.

### Cambiado

- El motor IDP devuelve `mensajeFirmado`, el mensaje EIP-712 exacto que firmó, para que el oráculo lo verifique sin recalcularlo.

## [0.2.0] - 2026-10-23

Motor de IA base (OE2) y capa blockchain completa (OE3).

### Añadido

- **Smart contracts (OE3)** en `packages/contracts`, con Solidity 0.8.29, OpenZeppelin 5 y Foundry:
  - `OracleAttesterResolver`: resolver de EAS para el esquema `DocumentoValidado`, que solo acepta atestaciones del rol `ORACLE`;
  - `GuaranteeToken`: token ERC-20 de garantía simulado;
  - `LeaseManager` (UUPS, ERC-7201, ERC-5192): ciclo de vida del arriendo, firmas EIP-712 de las partes, depósito en garantía, pagos, mora con tope y liquidación;
  - script de despliegue con matriz de roles en `AccessManager` y renuncia del desplegador;
  - 34 pruebas unitarias, de fuzz e invariantes, con cobertura del 99 % de líneas.
- **Red Hyperledger Besu (OE3)** en `infra/besu`: 4 validadores QBFT (Besu 26.9.0), permisionamiento de nodos y cuentas, Blockscout opcional y `red.sh` para generar, iniciar, desplegar y verificar la red.
- **Motor IDP (OE2)** en `services/idp`, con Python 3.12 y FastAPI:
  - preprocesamiento con OpenCV (perspectiva, inclinación, ruido y contraste);
  - OCR con PaddleOCR PP-OCRv5 y Tesseract como línea base;
  - extractor dual: Claude por API y un VLM local con Ollama, con estrategias de respaldo y de consenso;
  - reglas deterministas (dígito verificador de cédula y RUC, vigencias, coherencia de nombre e identificación, anclaje al texto del OCR);
  - política de decisión versionada (aprobado, revisión humana o rechazado);
  - resultado firmado con EIP-712 para el oráculo;
  - 118 pruebas con cobertura mínima del 90 % e imagen Docker.
- ADR 0011 (un solo `LeaseManager`) y ADR 0012 (extractor dual).
- Jobs de CI: "Smart contracts", "Motor IDP (Python)" y "Red Besu (QBFT)", que levanta la red real, despliega y verifica roles y permisos.
- Proceso de versionado: este registro de cambios, `scripts/version.mjs` y el workflow «Publicación», que crea el tag y el GitHub Release de cada versión nueva que llega a `main` (ADR 0013).

### Cambiado

- La ADR 0004 (Supabase Auth) pasa a confirmada.
- El motor IDP queda en la red interna: solo lo invoca la API del módulo, con token de servicio.

## [0.1.0] - 2026-10-22

Arquitectura y gobernanza (OE1).

### Añadido

- Monorepo pnpm + Turborepo con la estructura de `apps/api`, `apps/oracle`, `services/idp`, `packages/contracts` y `packages/sdk`.
- Arquitectura: componentes, flujo TO-BE, máquina de estados del arriendo y modelo de dominio.
- Gobernanza: roles, matriz de permisos y clasificación de datos off-chain y on-chain.
- ADR 0001 a 0010.
- Contrato de API v1: OpenAPI 3.1 validado con Redocly y JSON Schema de los eventos de webhook, con pruebas.
- Docker Compose local (PostgreSQL y Redis) y CI en GitHub Actions.

[Sin publicar]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.20.0...HEAD
[0.20.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.19.0...v0.20.0
[0.19.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.18.0...v0.19.0
[0.18.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.17.0...v0.18.0
[0.17.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.16.0...v0.17.0
[0.16.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.15.1...v0.16.0
[0.15.1]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.15.0...v0.15.1
[0.15.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.12.1...v0.13.0
[0.12.1]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.12.0...v0.12.1
[0.12.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/releases/tag/v0.1.0
