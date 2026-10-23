# apps/api: API del módulo (NestJS + Prisma)

Puerta de entrada de la plataforma BEMANI al módulo (OE4). Recibe expedientes y documentos, los hace validar por el motor IDP, pide al oráculo que los ateste en EAS y avisa a la plataforma por webhooks firmados. Decisiones: [ADR 0017](../../docs/adr/0017-api-de-integracion.md) (API, outbox, idempotencia, webhooks) y [ADR 0018](../../docs/adr/0018-custodia-cifrado-y-huella.md) (custodia, cifrado y huella con sal).

El contrato es [`packages/api-contract/openapi.yaml`](../../packages/api-contract/openapi.yaml): los cuerpos se validan con sus esquemas y las pruebas de integración validan cada respuesta contra él.

```mermaid
sequenceDiagram
  participant P as Plataforma
  participant A as API
  participant DB as PostgreSQL (esquema gobernanza)
  participant Q as Redis (BullMQ)
  participant I as Motor IDP
  participant O as Oráculo
  P->>A: POST /v1/expedientes/{id}/documentos (Idempotency-Key)
  A->>A: cifra el archivo y calcula la huella con sal
  A->>DB: documento RECIBIDO + bitácora + outbox
  A-->>P: 202
  DB-->>Q: despachador del outbox: api.validaciones
  Q->>A: validar-documento
  A->>I: archivo, tipo, sal y datos declarados
  I-->>A: resultado firmado EIP-712 sobre la huella
  A->>DB: validación + outbox (atestar-documento)
  DB-->>Q: oraculo.atestaciones
  Q->>O: atestar-documento
  O-->>Q: api.resultados-oraculo (ATESTADO)
  Q->>A: resultado-atestacion
  A->>DB: documento ATESTADO + outbox (evento)
  A->>P: webhook documento.validado (HMAC-SHA256)
```

## Endpoints

| Operación | Ruta | Quién |
| --- | --- | --- |
| `crearExpediente` | `POST /v1/expedientes` | Administrador, arrendador (queda como parte) o cuenta con `expedientes:write` |
| `obtenerExpediente` | `GET /v1/expedientes/{id}` | Partes, administrador, auditor y quien lo creó |
| `agregarParte` | `POST /v1/expedientes/{id}/partes` | Arrendador del expediente, administrador o `expedientes:write` |
| `subirDocumento` | `POST /v1/expedientes/{id}/documentos` | Cada parte, sus propios documentos (PDF, JPEG o PNG hasta 15 MB); responde 202 |
| `obtenerValidacion` | `GET /v1/documentos/{id}/validacion` | Dueño del documento y administrador (con los campos extraídos) |
| `decidirRevision` | `POST /v1/validaciones/{id}/decision` | Administrador; firma `DecisionRevision` con su cuenta custodiada |
| `revocarAtestacion` | `POST /v1/documentos/{id}/revocacion` | Administrador; firma `RevocacionAtestacion`; responde 202 |
| `verificarDocumento` | `GET /v1/verificar/{huella}` | Público: solo informa documentos atestados |
| `listarAuditoria` | `GET /v1/auditoria` | Administrador y auditor, completa; el resto de usuarios, sus acciones |
| `suscribirWebhook` | `POST /v1/webhooks` | Cuenta con `webhooks:write`; devuelve el secreto una sola vez |
| `emitirTokenServicio` | `POST /v1/oauth/token` | Cuentas de servicio (*client credentials*) |
| `obtenerSalud` | `GET /salud` | Público |

Todo `POST`, salvo el de tokens, exige `Idempotency-Key`. Los errores son RFC 9457 (`application/problem+json`). Los contratos y pagos llegan en la versión 0.7.0.

### Estados del documento

```mermaid
stateDiagram-v2
  [*] --> RECIBIDO
  RECIBIDO --> PROCESANDO: validar-documento
  PROCESANDO --> APROBADO: IDP aprueba
  PROCESANDO --> REVISION_HUMANA: IDP duda
  PROCESANDO --> RECHAZADO: IDP rechaza, no procesable, huella distinta o reintentos agotados
  REVISION_HUMANA --> APROBADO: administrador aprueba (firma)
  REVISION_HUMANA --> RECHAZADO: administrador rechaza
  APROBADO --> ATESTADO: oráculo atesta
  APROBADO --> RECHAZADO: oráculo rechaza
  ATESTADO --> REVOCADO: administrador revoca y el oráculo confirma
```

Un documento rechazado o revocado deja de bloquear a su parte, que puede subir otro del mismo tipo. El expediente pasa a `APROBADO` cuando el arrendador, el arrendatario y cada garante tienen atestados los documentos obligatorios de la política v1, y vuelve a `EN_VALIDACION` si se revoca uno.

### Webhooks

Eventos: `documento.validado` (atestado on-chain), `documento.requiere_revision`, `documento.rechazado`, `documento.revocado` y `expediente.aprobado`. Solo llevan ids, nunca datos personales. Cada entrega trae:

- `X-Gobernanza-Event`: el tipo;
- `X-Gobernanza-Signature: t=<unix>,v1=<hex>`, con `v1 = HMAC-SHA256(secreto, "<t>.<cuerpo crudo>")`.

La plataforma recalcula la firma, descarta marcas de tiempo viejas y usa `id` como clave de idempotencia. Si no responde 2xx, la entrega se reintenta hasta 12 veces durante unas 23 horas.

## Arquitectura

| Capa | Contenido |
| --- | --- |
| `src/domain` | Modelo, reglas del expediente y del documento, matriz de permisos, política versionada y puertos. Sin NestJS, Prisma ni viem. |
| `src/application` | Casos de uso: `CrearExpediente`, `AgregarParte`, `SubirDocumento`, `ValidarDocumento`, `DecidirRevision`, `RevocarAtestacion`, `AplicarResultadoOraculo`, `VerificarDocumento`, `ListarAuditoria`, `SuscribirWebhook`, `RepartirEvento` y `EntregarWebhook`. |
| `src/infrastructure` | Adaptadores: HTTP (NestJS sobre Fastify), Prisma, outbox y BullMQ, cliente del IDP, custodia HKDF y EIP-712 (viem), AES-256-GCM, almacén en disco o Supabase Storage, tokens (jose). |
| `src/contenedor.ts` | Raíz de composición. |
| `prisma/` | Esquema `gobernanza` y migraciones. |

## Configuración

Las variables están en [`.env.example`](../../.env.example).

| Variable | Descripción |
| --- | --- |
| `DATABASE_URL`, `REDIS_URL` | PostgreSQL y Redis de `infra/docker-compose.yml`. |
| `CHAIN_ID` | Chain id de los dominios EIP-712; el mismo que `IDP_CHAIN_ID` y `ORACULO_CHAIN_ID`. |
| `SUPABASE_JWKS_URL` o `SUPABASE_JWT_SECRET`, `SUPABASE_JWT_ISSUER`, `SUPABASE_JWT_AUDIENCE` | Verificación de los JWT de usuarios. El rol va en `gobernanza_role`, en la raíz o en `app_metadata`. |
| `API_SECRETO_TOKENS`, `API_EMISOR_TOKENS`, `API_CUENTAS_SERVICIO` | Tokens de cuentas de servicio. Las cuentas son JSON: `[{"clienteId", "secretoSha256", "scopes"}]`. |
| `API_CLAVE_MAESTRA` | 32 bytes en hex: envuelve la clave de cada expediente y los secretos de webhooks. En producción, Vault Transit o un KMS. |
| `API_SEMILLA_CUSTODIA` | 32 bytes en hex: deriva las cuentas custodiadas. Cambiarla cambia todas las direcciones. |
| `API_ALMACEN` | `disco` (con `API_ALMACEN_DIRECTORIO`) o `supabase` (con `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` y `STORAGE_BUCKET` privado). |
| `IDP_URL`, `IDP_TOKEN_SERVICIO` | Motor IDP en la red privada. |
| `API_EXIGIR_MFA_ADMIN` | `true` para exigir sesión con segundo factor (`aal2`) en las decisiones del administrador. |
| `API_WEBHOOKS_HTTP` | `true` para aceptar webhooks `http` (solo desarrollo). |
| `API_PUERTO`, `API_NIVEL_REGISTRO` | Por defecto 3000 e `info`. |

Las direcciones de los administradores van en `ORACULO_ADMINISTRADORES`. Se obtienen con:

```bash
pnpm --filter @gobernanza/api build
pnpm --filter @gobernanza/api cuenta:direccion <id-de-supabase-del-administrador>
```

## Desarrollo

```bash
pnpm infra:up                                    # PostgreSQL + Redis
pnpm --filter @gobernanza/api migrar             # migraciones (DATABASE_URL)
pnpm --filter @gobernanza/api lint               # Biome
pnpm --filter @gobernanza/api typecheck          # TypeScript 7
pnpm --filter @gobernanza/api test               # unitarias, sin infraestructura
pnpm --filter @gobernanza/api test:integracion   # PostgreSQL y Redis reales
pnpm --filter @gobernanza/api test:cobertura     # todas, con umbral del 90 %
pnpm --filter @gobernanza/api build && pnpm --filter @gobernanza/api start
docker build -f apps/api/Dockerfile -t gobernanza-api .
```

Las pruebas de integración crean una base nueva en el servidor de `DATABASE_URL_PRUEBAS` (por omisión `postgresql://gobernanza:gobernanza@localhost:5432/postgres`, con un rol que pueda crear bases), aplican las migraciones y usan la base 15 de `REDIS_URL_PRUEBAS`. Simulan el IDP (con la firma EIP-712 del vector de prueba), Supabase Auth (JWKS ES256), el oráculo (verifica las firmas como `apps/oracle`) y la plataforma que recibe los webhooks:

- `test/integracion/flujo-documentos.test.ts` recorre un expediente completo: tokens, idempotencia, permisos, documentos aprobados, en revisión humana y rechazados, aprobación del expediente, revocación, verificación pública y bitácora encadenada;
- `test/integracion/colas.test.ts` cubre el IDP caído, los mensajes inválidos, el outbox, los reintentos de webhooks y el segundo factor del administrador.

En la imagen, las migraciones se aplican con `docker run --rm --env-file .env gobernanza-api npm run migrar`.
