# ADR 0017: API de integración con NestJS y Prisma, outbox transaccional y validación desde el contrato

- Estado: Aceptada
- Fecha: 2026-10-23

## Contexto

Hasta la versión 0.5.0, el motor IDP, el oráculo y los contratos funcionan, pero cada uno por separado. La plataforma BEMANI no tiene cómo usar el módulo, porque `apps/api` solo tenía el README. Las ADR 0001, 0003, 0004 y 0009 fijaron el estilo: API-first, hexagonal, JWT de Supabase y outbox con BullMQ. Faltaba decidir cómo se materializan.

Hay cuatro fuerzas:

- **Contrato como fuente de verdad.** `openapi.yaml` ya define 22 operaciones. Duplicar sus esquemas en DTO con decoradores abre la puerta a que el código y el contrato diverjan.
- **Operaciones lentas que fallan.** El IDP tarda decenas de segundos y la cadena confirma en bloques. Ninguna de las dos cosas puede ocurrir dentro de una petición HTTP, y ningún evento se puede perder si la API cae entre la base de datos y la cola.
- **Reintentos de la plataforma.** El frontend y el backend Next.js reintentan ante cortes de red. Un `POST` repetido no puede crear dos expedientes ni subir dos veces un documento.
- **Evidencia para la tesis.** Cada decisión humana y cada efecto on-chain debe quedar en una bitácora que permita detectar alteraciones.

## Decisión

1. **NestJS 12 sobre Fastify, solo como adaptador HTTP.**
   - El dominio y los casos de uso no importan NestJS, Prisma ni viem (ADR 0003).
   - `contenedor.ts` construye los adaptadores y los casos de uso. NestJS los recibe ya armados como proveedores con token explícito (`@Inject`), sin depender de los metadatos de tipos del compilador.
   - Persistencia con Prisma 7 (cliente sin motor nativo y adaptador `pg`) en el esquema `gobernanza`, con migraciones versionadas de Prisma Migrate.
2. **Validación desde el contrato.**
   - Los cuerpos de las peticiones se validan con ajv contra los esquemas de `components.schemas` de `openapi.yaml` (OpenAPI 3.1 usa JSON Schema 2020-12), sin DTO duplicados.
   - Las pruebas de integración validan cada respuesta contra el mismo contrato.
   - Los mensajes con el oráculo se validan con los esquemas de `events/internos`.
3. **Outbox transaccional (ADR 0009).**
   - Cada cambio de estado escribe en la misma transacción la fila del agregado, la entrada de la bitácora y los mensajes de `outbox_evento`.
   - Un despachador publica las filas pendientes en BullMQ con `jobId` igual al id de la fila. Así, publicar dos veces la misma fila no duplica el trabajo.
   - Colas:

     | Cola | Productor | Consumidor | Contenido |
     | --- | --- | --- | --- |
     | `api.validaciones` | API | API (llama al IDP) | `validar-documento` |
     | `oraculo.atestaciones` | API | oráculo | `atestar-documento`, `revocar-atestacion` |
     | `api.resultados-oraculo` | oráculo | API | `resultado-atestacion` |
     | `api.eventos` | API | API (reparte a suscriptores) | evento de dominio |
     | `api.webhooks` | API | API (entrega HTTP) | una entrega por suscripción |
4. **Máquina de estados del documento.**
   - Estados: RECIBIDO → PROCESANDO → APROBADO, REVISION_HUMANA o RECHAZADO; APROBADO → ATESTADO → REVOCADO.
   - REVISION_HUMANA pasa a APROBADO o RECHAZADO según la decisión del administrador.
   - Un rechazo del oráculo deja el documento RECHAZADO con el motivo, y la parte puede subir otro.
   - Los resultados del oráculo se aplican de forma idempotente por documento: ATESTADO y REVOCADO prevalecen sobre RECHAZADO, como dice la ADR 0015.
   - El expediente pasa a APROBADO cuando todos los documentos obligatorios de la política vigente están ATESTADOS para un arrendador y un arrendatario. Vuelve a EN_VALIDACION si se revoca uno.
5. **`Idempotency-Key` obligatoria en todo `POST`.**
   - La clave se guarda con el principal, la ruta, la huella de la petición y la respuesta.
   - Repetir la clave con la misma petición devuelve la respuesta guardada.
   - Repetirla con otra petición responde 422. Repetirla mientras la primera sigue en curso responde 409.
6. **Autenticación.**
   - Usuarios: JWT de Supabase verificado con JWKS. El rol llega en `gobernanza_role`, en la raíz o en `app_metadata` (ADR 0004).
   - Cuentas de servicio: `POST /v1/oauth/token` con *client credentials* (RFC 6749, sección 4.4) entrega un JWT propio de 15 minutos con sus *scopes*. Los secretos se configuran como hash SHA-256, nunca en claro.
   - La autorización por rol y por pertenencia al expediente vive en el dominio, porque depende de los datos.
7. **Webhooks.**
   - Cada suscripción tiene su secreto, que se entrega una sola vez y se guarda cifrado (ADR 0018).
   - La firma va en `X-Gobernanza-Signature: t=<unix>,v1=<HMAC-SHA256(secreto, "t.cuerpo")>`.
   - Hasta 12 intentos con espera exponencial desde 20 segundos: el último ocurre unas 23 horas después del primero.
   - Solo se aceptan URL `https`, salvo que la configuración permita `http` en desarrollo.
8. **Bitácora encadenada.**
   - Cada evento guarda el hash SHA-256 del anterior. Un candado consultivo de PostgreSQL serializa las inserciones para que la cadena no se bifurque.
   - El texto de los motivos queda off-chain. On-chain y en el oráculo solo viaja su hash (ADR 0015).
9. **Errores RFC 9457** (`application/problem+json`) para todo error, también los de validación y autenticación.

## Alternativas descartadas

- **DTO con class-validator:** es lo idiomático en NestJS, pero duplica el contrato y exige metadatos de tipos en tiempo de compilación.
- **Llamar al IDP dentro de la petición:** simplifica el código, pero una validación de 30 segundos agota los tiempos de espera del gateway y se pierde si la API se reinicia.
- **Publicar en Redis después del `COMMIT`, sin outbox:** si la API cae entre ambos pasos, el documento queda aprobado y nunca se atesta.
- **Servidor OAuth externo para las cuentas de servicio:** añade infraestructura. El módulo solo tiene uno o dos clientes, la plataforma y las pruebas.
- **Raw SQL con `pg`, como el oráculo:** el oráculo tiene tres tablas, mientras que la API tiene un modelo de dominio de diez entidades con relaciones. Prisma da migraciones y tipos generados desde un esquema único.

## Consecuencias

- **Integración completa.** La plataforma puede crear expedientes, subir documentos y recibir webhooks. El resultado de la IA y la atestación on-chain llegan solos, sin que la plataforma consulte el estado.
- **Coherencia entre caídas.** Un mensaje se publica al menos una vez. Los consumidores son idempotentes: el oráculo por documento (ADR 0014) y la API por documento y estado.
- **El contrato manda.** Un cambio en `openapi.yaml` cambia la validación de la API sin tocar código, y las pruebas fallan si una respuesta deja de cumplirlo.
- **Pendiente para la versión 0.7.0:** contratos, pagos y el SDK. Para la 0.8.0: el gateway Traefik con límite de peticiones y las pruebas de carga, estrés y seguridad.
