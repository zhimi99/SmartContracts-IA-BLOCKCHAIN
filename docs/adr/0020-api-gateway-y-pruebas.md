# ADR 0020: API Gateway con Traefik y pruebas de carga, estrés y seguridad

- Estado: Aceptada
- Fecha: 2026-10-30

## Contexto

La ADR 0017 dejó dos tareas para la versión 0.8.0: el gateway Traefik con límite de peticiones y las pruebas de carga, estrés y seguridad. Ambas cierran el OE4. Hasta la versión 0.7.0, la API escuchaba directamente en el puerto 3000, sin TLS, sin límite de peticiones y sin CORS, por lo que el frontend de la plataforma no podía llamarla desde el navegador.

Hay cinco fuerzas:

- **La API es un solo proceso de Node.** Un cliente que abusa (adivina secretos de cuentas de servicio, sube archivos sin parar o abre cientos de conexiones) degrada el servicio de todos.
- **Separar responsabilidades.** El transporte (TLS, HSTS, CORS) y la protección del borde no son reglas de negocio. No deben vivir en el dominio ni en los casos de uso (ADR 0003).
- **Superficie mínima.** Solo deben quedar expuestas las rutas del contrato.
- **Evidencia medible.** La tesis necesita resultados reproducibles de rendimiento y de seguridad, con umbrales explícitos, y no solo la afirmación de que el sistema funciona.
- **No romper lo que funciona.** La API, el SDK y las pruebas existentes siguen igual. El gateway se agrega delante sin cambiar el código de la API.

## Decisión

1. **Traefik v3.7 como gateway de borde** (`infra/gateway`).
   - Usa el proveedor de archivos y no el de Docker. Así el gateway no monta el socket de Docker, que equivale a tener acceso de root al host.
   - La configuración estática va en argumentos del contenedor, porque Traefik no combina un archivo estático con variables de entorno.
   - La configuración dinámica (`dinamica/api.yml`) es una plantilla de Go. Se ajusta con las variables `GATEWAY_*` y no contiene secretos.
   - Se desactivan el dashboard y la API de Traefik. Las métricas Prometheus y el ping quedan en un punto de entrada interno (`:8082`) que no se publica.
   - El contenedor corre sin privilegios: usuario sin privilegios, sistema de archivos de solo lectura, sin capacidades y con `no-new-privileges`.
2. **Solo se publica el contrato.** El gateway enruta `/v1/*` y `/salud`. Cualquier otra ruta responde 404 sin llegar a la API. La API, PostgreSQL y Redis quedan en la red interna.
3. **Transporte.**
   - TLS 1.2 con ECDHE y cifrado AEAD (AES-GCM o ChaCha20-Poly1305), y TLS 1.3. No se aceptan TLS 1.0 ni 1.1, ni los cifrados CBC, 3DES o sin secreto perfecto hacia adelante.
   - HSTS de un año. HTTP redirige con 301 a HTTPS.
   - En las pruebas, el certificado es autofirmado. En producción se usa un certificado propio (`GATEWAY_CERTIFICADO`) o ACME (`GATEWAY_RESOLVEDOR_TLS`).
4. **Protecciones por capas.** Cada ruta encadena middlewares según su riesgo:

   | Middleware | Amenaza | Respuesta |
   | --- | --- | --- |
   | `cabeceras` | *Clickjacking*, *sniffing* de tipos, fuga del `Referer`, caché de datos personales, divulgación del servidor | Cabeceras OWASP (HSTS, `nosniff`, `DENY`, CSP `default-src 'none'`, `no-store`, CORP `same-origin`) sin `Server`. CORS solo para los orígenes de `GATEWAY_ORIGENES_CORS`, con *preflight* resuelto en el gateway |
   | `limite-general` | Abuso o denegación de servicio por un cliente | 50 peticiones por segundo por IP, con ráfaga de 100; si se excede, 429 con `Retry-After` |
   | `limite-publico` | Enumeración de huellas en la verificación pública | 10 por segundo por IP, con ráfaga de 20 |
   | `limite-documentos` | Llenado del almacén y de la cola del IDP | 2 subidas por segundo por IP, con ráfaga de 10 |
   | `limite-oauth` | Adivinación de secretos de cuentas de servicio | 10 por minuto por IP, con ráfaga de 5 |
   | `concurrencia` | Un cliente acapara las conexiones de la API | 40 peticiones simultáneas por IP; si se excede, 429 |
   | `cuerpo-json` y `cuerpo-documentos` | Cuerpos enormes o enviados lentamente | El gateway lee el cuerpo completo antes de pasarlo a la API. Rechaza con 413 lo que pase de 1 MiB, o de 16 MiB al subir un documento |
   | `cortacircuitos` | Fallo en cascada | Si más de la mitad de las respuestas son 5xx o errores de red, responde 503 durante 10 segundos |
   | Punto de entrada | *Slowloris*, cabeceras que se hacen pasar por otras, recorrido de rutas | Tiempos de lectura y escritura de 60 segundos. Descarta las cabeceras con alias (`X_Forwarded_For`) y rechaza con 400 los caracteres codificados `%2F`, `%5C`, `%00`, `%3B`, `%25`, `%3F` y `%23` |

5. **El JWT se verifica en la API, no en el gateway.** El diagrama de componentes ([`docs/arquitectura`](../arquitectura/README.md)) ponía la verificación del JWT en el gateway. Se descarta por tres razones:
   - Traefik OSS no tiene un middleware JWT. Los plugins de terceros se descargan al arrancar, lo que agrega una dependencia de la cadena de suministro en el borde.
   - `forwardAuth` sumaría un salto de red por petición para repetir lo que la API ya hace con JWKS.
   - La autorización depende de los datos (pertenencia al expediente), así que la API la tiene que hacer de todos modos.

   La API sigue verificando cada token (ADR 0004 y 0017), y el gateway limita las peticiones aunque no traigan token.
6. **IP del cliente.**
   - Por omisión, los límites cuentan por la IP de la conexión.
   - Detrás de un balanceador de confianza, `GATEWAY_IPS_CONFIABLES` y `GATEWAY_PROFUNDIDAD_IP=1` toman la IP de `X-Forwarded-For`.
   - Si una petición llega a ese gateway sin pasar por el balanceador, Traefik borra la cabecera y la petición comparte un solo cupo con las demás que lleguen igual. Nadie puede elegir su propia IP para evadir el límite.
7. **Respuestas del gateway en el contrato.**
   - Cada operación de `openapi.yaml` documenta el 429 (`DemasiadasPeticiones`, en texto plano con `Retry-After`).
   - La descripción general menciona el 413 y el 503.
   - El SDK expone `reintentarEnSegundos` en `ErrorApi` para que la plataforma espere lo que pide el gateway.
8. **Pruebas como código** (`pruebas/`), con umbrales que fallan la ejecución:

   | Tipo | Herramienta | Qué mide | Dónde corre |
   | --- | --- | --- | --- |
   | Humo | k6 | El flujo del alta de un arriendo cumple los SLO | CI, en cada PR |
   | Carga | k6, 50 usuarios durante 3 minutos | Latencia p95 y errores con la carga esperada | Bajo demanda (`rendimiento.yml`) |
   | Estrés | k6, de 50 a 400 usuarios | Punto de quiebre y recuperación | Bajo demanda |
   | Picos | k6, de 10 a 300 usuarios en 10 segundos | Respuesta ante una subida brusca | Bajo demanda |
   | Sobrecosto del gateway | k6, la misma tasa con gateway y sin él | Latencia que agrega el gateway | Bajo demanda |
   | Seguridad del gateway | k6 y openssl | Transporte, cabeceras, superficie, CORS, tamaños, límites, JWT alterados, IDOR y roles | CI, en cada PR |
   | DAST | OWASP ZAP (*API scan* con `openapi.yaml`) | Vulnerabilidades web con un token de administrador. El gateway sube sus límites durante el análisis, como con un escáner autorizado, para que los 429 no parezcan efectos de las cargas | CI, en cada PR |
   | SCA | OSV-Scanner | CVE en `pnpm-lock.yaml` y `uv.lock` (bloquea), y en las imágenes de la API y el oráculo (informe) | `seguridad.yml`: PR, `main` y cada semana |
   | Secretos | Gitleaks | Secretos en todo el historial de git | `seguridad.yml` |
   | SAST de contratos | Slither | Detectores de vulnerabilidades de Solidity | `seguridad.yml` |

   Los SLO de la API a través del gateway son p95 < 300 ms en las lecturas, < 500 ms en las escrituras JSON y < 1 s en la subida de un documento de 200 KiB, con menos del 1 % de errores. Los resultados medidos están en [`docs/pruebas`](../pruebas/README.md).
9. **El IDP queda fuera de las pruebas de rendimiento.** Su latencia la fija el modelo de IA (ADR 0012), no la integración. Las pruebas miden la API y el gateway. Las validaciones se encolan como en producción y se reintentan en segundo plano sin afectar las respuestas HTTP.

## Alternativas descartadas

- **Kong, Apache APISIX o Envoy:** tienen JWT y límites distribuidos incluidos, pero suman una base de datos o un plano de control para un solo servicio. El plan aprobado (v2 y v3) ya había elegido Traefik.
- **Límite de peticiones dentro de la API (`@fastify/rate-limit`):** cuando el límite actúa, la petición ya ocupó el proceso de Node. Además, mezcla la protección del borde con la aplicación.
- **Límite distribuido con Redis:** Traefik 3.7 lo permite (`rateLimit.redis`). Con una sola réplica del gateway agrega un viaje a Redis en cada petición sin beneficio. Se activa al escalar el gateway horizontalmente.
- **Proveedor de Docker con etiquetas:** es más cómodo, pero exige montar el socket de Docker.
- **Trivy para las imágenes:** OSV-Scanner revisa los lockfiles y las imágenes con la misma base de vulnerabilidades. Así hay una herramienta menos que mantener.
- **Reintentos en el gateway:** un `POST` reintentado por el gateway sin `Idempotency-Key` podría ejecutarse dos veces. Los reintentos quedan en el cliente, que conserva la clave (ADR 0017).

## Consecuencias

- **El frontend puede llamar a la API.** El navegador llega por HTTPS con CORS, y el backend Next.js usa la misma URL.
- **La API queda protegida sin cambiar su código.** Los límites y tamaños son configurables por entorno y cada rechazo queda en el registro de accesos JSON, que nunca guarda `Authorization`.
- **Hallazgos corregidos en esta versión.**
  - Slither detectó que `OracleAttesterResolver` ignoraba el retardo de ejecución del rol ORACLE. Ahora solo acepta el rol sin retardo, porque el resolver no puede comprobar una operación programada en el AccessManager.
  - ZAP pidió la cabecera `Cross-Origin-Resource-Policy`. El gateway envía `same-origin`, que solo afecta a las peticiones *no-cors* y no a las llamadas con CORS del frontend.
  - OSV-Scanner encontró 33 vulnerabilidades en 8 paquetes que llegaban con `hardhat` 2.23, dependencia de `eas-contracts`. El módulo solo importa los `.sol` de EAS, así que un *override* de pnpm quita `hardhat` y las dependencias quedan sin vulnerabilidades conocidas.
- **Evidencia reproducible.** Cada PR corre la prueba de humo, las pruebas de seguridad, el análisis TLS y ZAP contra la pila completa. Los perfiles largos se corren bajo demanda y publican sus resultados como artefactos.
- **Pendiente para producción:**
  - certificado real o ACME y `GATEWAY_SNI_ESTRICTO=true`;
  - las IP del balanceador en `GATEWAY_IPS_CONFIABLES`;
  - un límite propio para el backend de la plataforma si concentra el tráfico de todos sus usuarios en una sola IP.
