# Resultados de las pruebas de rendimiento y seguridad (v0.8.0)

Evidencia del OE4: rendimiento y seguridad de la API del módulo a través del API Gateway ([ADR 0020](../adr/0020-api-gateway-y-pruebas.md)). Las pruebas están en [`pruebas`](../../pruebas/README.md) y los resúmenes completos de cada ejecución, en [`resultados`](resultados).

## Resumen

| Dimensión | Resultado |
| --- | --- |
| Carga esperada (50 usuarios, 3 min) | 13 020 peticiones, **0 % de errores**, p95 global de **46 ms**. Cumple los 17 umbrales de SLO |
| Sobrecosto del gateway | **+1,7 ms** de mediana por petición (TLS y proxy). El p95 no cambia: 53 ms con gateway frente a 52 ms sin él |
| Estrés (hasta 400 usuarios) | 63 812 peticiones, **0 % de errores**. La latencia sube (p95 de 1,6 s) pero el servicio no falla |
| Picos (de 10 a 300 usuarios en 10 s) | 17 906 peticiones, **0 % de errores**, p95 de 1,0 s |
| Seguridad del gateway | **81 de 81** controles: transporte, cabeceras, superficie, CORS, tamaños, límites, JWT alterados, IDOR y roles |
| TLS | **7 de 7**: acepta TLS 1.3 y TLS 1.2 con ECDHE y AEAD; rechaza TLS 1.0, 1.1, CBC, 3DES y suites sin secreto perfecto hacia adelante |
| Contratos inteligentes (Slither 0.11.6) | 1 hallazgo de impacto medio, **corregido**. Quedan 8 de impacto bajo y 2 informativos, revisados y aceptados (v0.15.0) |
| Dependencias (OSV-Scanner 2.7.0) | 33 vulnerabilidades en 8 paquetes transitivos, **eliminadas**. 0 en `pnpm-lock.yaml` (600 paquetes) y `uv.lock` (114 paquetes) |
| Secretos en el historial (Gitleaks 8.30.1) | **0** secretos. Un falso positivo, una dirección Ethereum pública en una prueba, queda excluido por regla |
| DAST (OWASP ZAP) | Corre en CI contra la pila completa en cada PR (job «API Gateway y pruebas de seguridad»). La primera ejecución marcó 14 inyecciones SQL que eran **falsos positivos**: el límite de peticiones intercalaba respuestas 429 y ZAP las leyó como diferencias causadas por sus cargas. Ahora el análisis corre con límites de escáner autorizado, y los límites se prueban aparte. También pidió `Cross-Origin-Resource-Policy`, que se **agregó** |

## Entorno de medición

- Fecha: 2026-10-30.
- Máquina: 4 vCPU y 15 GiB de RAM. El generador de carga, el gateway, la API, PostgreSQL 16 y Redis 7 comparten la máquina, así que los números son una cota inferior de lo que da cada componente con su propio servidor.
- Versiones: Traefik 3.7.15, k6 1.8.1, Node 22, una sola instancia de la API.
- Configuración del gateway: la de `infra/gateway`, con `GATEWAY_PROFUNDIDAD_IP=1`. Cada usuario virtual envía su propia IP del rango de pruebas 198.18.0.0/15, como lo haría un balanceador.
- Fuera del alcance: el motor IDP, cuya latencia depende del modelo de IA (ADR 0012). Las validaciones se encolan igual que en producción.

## Metodología

Cada iteración reproduce el alta de un arriendo tal como lo hace la plataforma. Son 7 peticiones, con una pausa de entre 0,5 y 1,5 s entre una operación y la siguiente:

1. El arrendador crea el expediente (`crearExpediente`) e invita al arrendatario (`agregarParte`).
2. Cada parte sube su cédula, un PDF sintético de 200 KiB (`subirDocumento`). La API lo cifra con AES-256-GCM, lo guarda y encola la validación.
3. Ambas partes consultan el expediente (`obtenerExpediente`).
4. Un tercero verifica una huella pública (`verificarDocumento`).

Los tokens son JWT de Supabase firmados por la prueba, con un usuario nuevo en cada iteración. Así la autorización por pertenencia al expediente se ejerce de verdad.

Objetivos de nivel de servicio (SLO):

| Operación | p95 | Errores |
| --- | --- | --- |
| Lecturas: `obtenerExpediente`, `verificarDocumento` | < 300 ms | < 1 % |
| Escrituras JSON: `crearExpediente`, `agregarParte` | < 500 ms | < 1 % |
| `subirDocumento` (200 KiB) | < 1 s | < 1 % |

En estrés y picos se busca el límite, así que los umbrales describen la degradación aceptable: p95 menor que 5 s y menos del 10 % de errores.

## Rendimiento

### Sobrecosto del gateway

Misma tasa de llegada (10 altas por segundo durante 2 minutos, unas 65 peticiones por segundo) contra la API directa y a través del gateway:

| Operación | Mediana directa (ms) | Mediana con gateway (ms) | Diferencia | p95 directa (ms) | p95 con gateway (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| `crearExpediente` | 13,8 | 15,6 | +1,8 | 40,0 | 37,1 |
| `agregarParte` | 15,8 | 17,4 | +1,6 | 46,6 | 42,9 |
| `subirDocumento` | 26,4 | 29,5 | +3,1 | 72,3 | 72,1 |
| `obtenerExpediente` | 7,7 | 9,7 | +2,0 | 27,2 | 27,2 |
| `verificarDocumento` | 2,7 | 4,1 | +1,4 | 12,3 | 14,3 |
| **Global** | 14,4 | 16,1 | **+1,7** | 52,0 | 53,1 |

El gateway agrega entre 1,4 y 3,1 ms de mediana. La subida es la que más suma, porque el gateway lee el cuerpo completo antes de pasarlo a la API. En el p95 la diferencia queda dentro de la variación entre ejecuciones. Ninguna de las dos configuraciones tuvo errores.

### Carga esperada

50 usuarios simultáneos: 1 minuto de subida, 3 minutos estables y 30 segundos de bajada.

| Operación | Peticiones | Mediana (ms) | p95 (ms) | p99 (ms) | SLO p95 | Errores |
| --- | ---: | ---: | ---: | ---: | --- | ---: |
| `crearExpediente` | 1 860 | 14,2 | 34,4 | 48,4 | < 500 ms: cumple | 0 % |
| `agregarParte` | 1 860 | 14,9 | 37,3 | 52,7 | < 500 ms: cumple | 0 % |
| `subirDocumento` | 3 720 | 24,5 | 61,6 | 84,9 | < 1 s: cumple | 0 % |
| `obtenerExpediente` | 3 720 | 8,0 | 23,8 | 33,3 | < 300 ms: cumple | 0 % |
| `verificarDocumento` | 1 860 | 3,3 | 11,3 | 15,5 | < 300 ms: cumple | 0 % |

Con la carga esperada, la latencia queda entre 5 y 16 veces por debajo de los SLO.

### Estrés y picos

| Perfil | Usuarios | Peticiones por segundo (media) | Mediana (ms) | p95 (ms) | p99 (ms) | Errores |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Estrés | de 50 a 400 en escalones de 1 min | 150,1 | 348,8 | 1 564,9 | 1 817,5 | 0 % |
| Picos | de 10 a 300 en 10 s, 1 min arriba | 86,5 | 305,5 | 1 029,3 | 1 219,7 | 0 % |

p95 por operación:

| Operación | Estrés, p95 (ms) | Picos, p95 (ms) |
| --- | ---: | ---: |
| `crearExpediente` | 1 340,7 | 847,4 |
| `agregarParte` | 1 340,7 | 855,7 |
| `subirDocumento` | 1 781,4 | 1 139,1 |
| `obtenerExpediente` | 456,9 | 294,2 |
| `verificarDocumento` | 445,2 | 284,7 |

Interpretación:

- **No hubo errores.** Bajo sobrecarga, las peticiones esperan en cola en lugar de fallar: el sistema degrada su latencia, no su corrección. No se dispararon el cortacircuitos (503) ni el límite de concurrencia (429), porque cada usuario tiene su propia IP y la API nunca falló.
- **Las escrituras son las primeras en degradarse.** Cada una abre una transacción con el candado de la bitácora encadenada (ADR 0017), escribe el outbox y, en la subida, cifra el archivo. Las lecturas se mantienen cerca de su SLO incluso con 300 usuarios (p95 de 294 ms en picos).
- **Capacidad con SLO.** En esta máquina compartida, la API cumple todos los SLO con 50 usuarios con un amplio margen. Con 300 usuarios, las lecturas siguen en su SLO, pero las escrituras lo superan (850 ms frente a 500 ms). El límite de los SLO de escritura está, entonces, entre 50 y 300 usuarios simultáneos por instancia.
- **Cuello de botella esperado.** Es el proceso único de Node de la API, que comparte 4 vCPU con PostgreSQL, el gateway y el generador. Para escalar, se agregan réplicas de la API detrás del gateway (el servicio `api` de Traefik admite varios servidores) y se activa el límite distribuido con Redis.

## Seguridad

### Gateway (81 controles)

[`seguridad-gateway.md`](resultados/seguridad-gateway.md) tiene el detalle. Los casos son:

| Caso | Qué se comprueba | Resultado |
| --- | --- | --- |
| Transporte | HTTP redirige con 301 a HTTPS; TLS 1.2 o superior | Cumple |
| Cabeceras | HSTS, `nosniff`, `DENY`, `no-referrer`, CSP `default-src 'none'`, `no-store`, `Cross-Origin-Resource-Policy: same-origin`, sin `Server`, en 200 y en 404 | Cumple |
| Superficie | `/`, `/dashboard/`, `/api/rawdata`, `/metrics`, `/ping`, `/v2`, `/docs` responden 404 | Cumple |
| Caracteres codificados | `%2F`, `%00` y `%5C` se rechazan con 400; `/v1/../../etc/passwd` no sale de las rutas publicadas | Cumple |
| CORS | El origen de la plataforma recibe `Access-Control-Allow-Origin`, un origen ajeno no | Cumple |
| Tamaños | JSON de 2 MiB y archivo de 17 MiB rechazados con 413 en el gateway | Cumple |
| Autenticación | Sin token, mal formado, firmado con otro secreto, `alg: none`, vencido, de otro emisor y de otra audiencia: 401 con RFC 9457 y sin trazas | Cumple |
| Autorización | IDOR sobre el expediente de otro (403); un tercero no invita ni sube documentos (403); un arrendatario o un rol desconocido no crean expedientes (403); la bitácora solo muestra las acciones propias | Cumple |
| Entradas | Texto con SQL se guarda como dato; un ejecutable disfrazado de PDF se rechaza (415); huella inválida (400); `POST` sin `Idempotency-Key` (400) | Cumple |
| Límites | La adivinación de secretos OAuth se corta con 429 y `Retry-After` desde la sexta petición; una ráfaga de 60 a una ruta pública recibe al menos 30 respuestas 429; otro cliente no se ve afectado | Cumple |

### TLS (openssl)

| Prueba | Esperado | Resultado |
| --- | --- | --- |
| TLS 1.3 | Acepta | Cumple |
| TLS 1.2 con ECDHE y AES-GCM | Acepta | Cumple |
| TLS 1.1 y TLS 1.0 | Rechaza (alerta `protocol version` del servidor) | Cumple |
| TLS 1.2 con CBC (AES128-SHA) | Rechaza | Cumple |
| TLS 1.2 sin secreto perfecto hacia adelante (AES256-GCM-SHA384) | Rechaza | Cumple |
| TLS 1.2 con 3DES | Rechaza | Cumple |

### Contratos inteligentes (Slither)

| Impacto | Detector | Ubicación | Decisión |
| --- | --- | --- | --- |
| Medio | `unused-return` | `OracleAttesterResolver._isOracle` ignoraba el retardo de ejecución que devuelve `AccessManager.hasRole` | **Corregido.** Un rol ORACLE concedido con retardo exige programar cada operación, y el resolver no puede comprobarlo. Ahora solo acepta el rol sin retardo. Lo cubre la prueba `test_ResolverRechazaOraculoConRetardoDeEjecucion` |
| Bajo | `calls-loop` (3) | `_isOracle` en `multiAttest` y `multiRevoke` de EAS; `_verifyAttestations` del `LeaseManager` | Aceptado: son llamadas de lectura a contratos propios de la red permisionada, y un arriendo verifica dos atestaciones |
| Bajo | `timestamp` (5) | Fin de plazo, plazo de gracia de la mora, vencimiento de la atestación y, desde la v0.15.0, el pago con fecha futura y los vencimientos que ya pasaron al terminar ([ADR 0026](../adr/0026-calendario-on-chain-y-canon-impago.md)) | Aceptado: los plazos son de días, y en QBFT los validadores son conocidos y no pueden desplazar la marca de tiempo de un bloque más allá de segundos |
| Informativo | `assembly`, `naming-convention` | Código de OpenZeppelin y la constante `ACCESS_MANAGER` | Aceptado |

El workflow «Seguridad» corre Slither en cada PR y falla con cualquier hallazgo de impacto medio o alto.

### Dependencias (OSV-Scanner)

El primer análisis encontró 33 vulnerabilidades (14 altas, 13 medias, 5 bajas y 1 sin clasificar) en `undici`, `adm-zip`, `serialize-javascript`, `tmp`, `uuid`, `cookie`, `elliptic` y `@fastify/busboy`. Todas llegaban por `hardhat` 2.23, que `@ethereum-attestation-service/eas-contracts` declara como dependencia aunque el módulo solo importa sus fuentes Solidity. Ninguna estaba en las imágenes de la API ni del oráculo.

Un *override* de pnpm (`pnpm-workspace.yaml`) quita `hardhat`. Con eso, el lockfile pierde 1 625 líneas y el análisis queda sin vulnerabilidades conocidas. El workflow «Seguridad» lo comprueba en cada PR y cada lunes.

## Reproducir

Los comandos de [`pruebas/README.md`](../../pruebas/README.md) levantan la misma pila con Docker Compose. En GitHub, el workflow «Rendimiento» corre los perfiles largos bajo demanda, y CI corre en cada PR la prueba de humo, las 81 comprobaciones de seguridad, TLS y ZAP.

## Pruebas funcionales F-01..F-30 (2026-12-09)

Ejecución real de las 30 pruebas funcionales con la pila local completa (modelo local Qwen2.5-VL 7B, política v3, oráculo y Besu): **20 de 30** coinciden con lo esperado; dictamen con mediana de 7,3 s y p95 de 14,0 s; atestación de los 11 aprobados con mediana de 10,5 s. Detalle por caso y entorno en [`funcionales-2026-12-09`](funcionales-2026-12-09/LEEME.md).
