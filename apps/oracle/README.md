# apps/oracle: Microservicio oráculo

Puente entre el motor de IA y la blockchain (OE4). Es el único componente con el rol `ORACLE` ([ADR 0008](../../docs/adr/0008-oraculo-unico-escritor.md)). En este incremento atesta en EAS los documentos aprobados por el motor IDP, una sola vez por documento ([ADR 0014](../../docs/adr/0014-oraculo-idempotente.md)).

```mermaid
sequenceDiagram
  participant API as API del módulo
  participant Q as Redis (BullMQ)
  participant O as Oráculo
  participant DB as PostgreSQL (esquema oraculo)
  participant EAS as EAS en Besu
  API->>Q: oraculo.atestaciones / atestar-documento
  Q->>O: trabajo
  O->>O: recupera el firmante EIP-712 y aplica la política
  O->>EAS: simula attest
  O->>O: firma la transacción
  O->>DB: PENDIENTE + transacción firmada
  O->>EAS: difunde y espera el recibo
  O->>DB: CONFIRMADA (easUid, bloque) + bitácora
  O->>Q: api.resultados-oraculo / resultado-atestacion
```

Los mensajes están definidos en [`packages/api-contract/events/internos`](../../packages/api-contract/events/internos). El oráculo atesta un resultado solo si cumple todo esto:

- la decisión es `APROBADO`;
- lo firmó una dirección de `ORACULO_FIRMANTES_IDP`;
- tiene menos de `ORACULO_ANTIGUEDAD_MAXIMA_S` de antigüedad;
- el receptor es válido.

La atestación vence según el tipo de documento: 365 días para la cédula y el contrato, y 90 días para el resto.

## Arquitectura

| Capa | Contenido |
| --- | --- |
| `src/domain` | Modelo, `PoliticaOraculo`, puertos y errores. Sin frameworks ni viem. |
| `src/application` | `AtestarDocumento`: idempotencia, transacción prefirmada y recuperación tras caídas. |
| `src/infrastructure` | Adaptadores: EIP-712 y EAS con viem, PostgreSQL con `pg`, BullMQ con ioredis. |
| `src/contenedor.ts` | Raíz de composición y servidor `GET /salud`. |
| `migraciones/` | SQL versionado del esquema `oraculo`; se aplica al iniciar. |

## Configuración

| Variable | Descripción |
| --- | --- |
| `ORACULO_RPC_URL`, `ORACULO_CHAIN_ID` | Nodo Besu (o anvil) y su chain id; el chain id también es el del dominio EIP-712 del IDP. |
| `ORACULO_EAS`, `ORACULO_ESQUEMA_DOCUMENTO` | `eas` y `documentSchema` de `packages/contracts/deployments/<chainId>.json`. |
| `ORACULO_CLAVE_PRIVADA` | Cuenta con rol `ORACLE` (`ORACULO_KEY` de `infra/besu/red/red.env`). Solo desarrollo; en producción, KMS o HSM. |
| `ORACULO_FIRMANTES_IDP` | Direcciones del IDP separadas por comas (la de `IDP_FIRMANTE_CLAVE_PRIVADA`). |
| `ORACULO_ANTIGUEDAD_MAXIMA_S` | Por defecto 86400. |
| `ORACULO_TOLERANCIA_FUTURO_S` | Por defecto 120. |
| `ORACULO_ESPERA_CONFIRMACION_MS` | Por defecto 30000. |
| `ORACULO_VIGENCIA_DIAS` | JSON por código de tipo, por ejemplo `{"3": 30}`. `0` = sin vencimiento. |
| `DATABASE_URL`, `REDIS_URL` | PostgreSQL y Redis de `infra/docker-compose.yml`. |
| `ORACULO_PUERTO`, `LOG_LEVEL` | Por defecto 8081 e `info`. |

## Desarrollo

```bash
pnpm --filter @gobernanza/oracle lint              # Biome
pnpm --filter @gobernanza/oracle typecheck         # TypeScript 7
pnpm --filter @gobernanza/oracle test              # unitarias, sin infraestructura
pnpm --filter @gobernanza/oracle test:integracion  # anvil + contratos, PostgreSQL y Redis
pnpm --filter @gobernanza/oracle test:cobertura    # todas, con umbral del 90 % de líneas
docker build -f apps/oracle/Dockerfile -t gobernanza-oraculo .
```

Las pruebas de integración levantan anvil, despliegan `DeployGobernanza.s.sol` y crean la base `oraculo_pruebas`. Necesitan `anvil` y `forge`, `pnpm infra:up` (o un PostgreSQL y un Redis locales). Sin acceso a la red, usa `FORGE_FLAGS="--use ~/.solc/solc-0.8.29 --offline"`.

`test/unit/mensajes-y-firma.test.ts` verifica la firma del vector compartido con el motor IDP, que también se comprueba en `services/idp/tests/unit/test_vector_oraculo.py`.

## Próximos incrementos

1. Decisiones de administrador firmadas para los resultados en revisión humana, y revocación de atestaciones.
2. Operaciones del `LeaseManager` (crear, firmar, activar, pagos, mora y terminación) y sincronización de eventos on-chain con la API.
3. Cuenta del oráculo respaldada por un KMS o HSM.
