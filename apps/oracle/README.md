# apps/oracle: Microservicio oráculo

Puente entre el motor de IA y la blockchain (OE4). Es el único componente con el rol `ORACLE` ([ADR 0008](../../docs/adr/0008-oraculo-unico-escritor.md)). Hace tres cosas, cada una una sola vez:

- **Atesta en EAS** los documentos aprobados por el motor IDP, o por un administrador si estaban en revisión humana ([ADR 0014](../../docs/adr/0014-oraculo-idempotente.md) y [ADR 0015](../../docs/adr/0015-revision-humana-y-revocacion.md)).
- **Revoca la atestación** cuando un administrador lo decide ([ADR 0015](../../docs/adr/0015-revision-humana-y-revocacion.md)).
- **Opera el arriendo en el `LeaseManager`**: lo crea, registra las firmas de las partes, lo activa, registra pagos, mora y pagos de multas, y lo termina ([ADR 0016](../../docs/adr/0016-operaciones-del-arriendo.md)).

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

Los mensajes están definidos en [`packages/api-contract/events/internos`](../../packages/api-contract/events/internos):

| Trabajo en `oraculo.atestaciones` | Mensaje | Firmas |
| --- | --- | --- |
| `atestar-documento` | `oraculo.atestar-documento` | IDP; y la del administrador si el resultado está en revisión humana |
| `revocar-atestacion` | `oraculo.revocar-atestacion` | Administrador |
| `operar-arriendo` | `oraculo.operar-arriendo` | Según la operación: ver la tabla de operaciones del arriendo |

Los desenlaces van a `api.resultados-oraculo`:

- `oraculo.resultado-atestacion`: `ATESTADO`, `RECHAZADO`, `REVOCADO` o `REVOCACION_RECHAZADA`;
- `oraculo.resultado-operacion`: `EJECUTADA` o `RECHAZADA`.

### Política

| Resultado del IDP | El oráculo atesta si... |
| --- | --- |
| `APROBADO` | lo firmó una dirección de `ORACULO_FIRMANTES_IDP` y tiene menos de `ORACULO_ANTIGUEDAD_MAXIMA_S` |
| `REVISION_HUMANA` | además trae la decisión `APROBADO` firmada por una dirección de `ORACULO_ADMINISTRADORES`, para ese resultado, tomada después de él y hace menos de `ORACULO_ANTIGUEDAD_MAXIMA_S`; el resultado tiene menos de `ORACULO_PLAZO_REVISION_S` |
| `RECHAZADO` | nunca |

En todos los casos el receptor debe ser válido. La atestación vence según el tipo de documento: 365 días para la cédula y el contrato, y 90 días para el resto.

Una revocación se ejecuta si la firmó una dirección de `ORACULO_ADMINISTRADORES` hace menos de `ORACULO_ANTIGUEDAD_MAXIMA_S`, y si el `easUid` y el `docHash` son los de la atestación vigente del documento.

Un rechazo que no dejó nada en la cadena no es definitivo: la siguiente solicitud del mismo documento se evalúa otra vez. Una atestación confirmada o revocada sí lo es: el oráculo republica su resultado.

### Revocación

```mermaid
sequenceDiagram
  participant API as API del módulo
  participant O as Oráculo
  participant DB as PostgreSQL
  participant EAS as EAS en Besu
  API->>O: revocar-atestacion (firma EIP-712 del administrador)
  O->>O: recupera el firmante y aplica la política
  O->>EAS: simula revoke
  O->>DB: REVOCANDO + transacción firmada
  O->>EAS: difunde y espera el evento Revoked
  O->>DB: REVOCADA + bitácora (actor = administrador)
  O->>API: REVOCADO
```

### Operaciones del arriendo

| Operación | Función del `LeaseManager` | El oráculo la ejecuta si... |
| --- | --- | --- |
| `CREAR` | `createLease` | el contrato no tiene arriendo y el calendario trae un vencimiento por período, creciente y dentro del plazo; el contrato exige atestaciones vigentes de ambas partes |
| `FIRMAR` | `sign` | el arriendo existe; el contrato verifica la firma EIP-712 `LeaseSignature` de la parte |
| `ACTIVAR` | `activate` | trae la decisión de un administrador autorizado para esa operación y ese arriendo |
| `REGISTRAR_PAGO` | `recordPayment` | además, el período es el pendiente on-chain y la fecha de pago no es futura |
| `MARCAR_MORA` | `markDelinquent` | el período es el pendiente on-chain; el contrato verifica el plazo de gracia |
| `LIQUIDAR_DEUDA` | `settleDebt` | trae la decisión de un administrador; el contrato limita el monto a la deuda |
| `TERMINAR` | `terminate` | trae la decisión de un administrador |

La decisión del administrador es la firma EIP-712 `DecisionArriendo` sobre el `operacionId`, el `leaseId`, la operación y el hash de sus parámetros on-chain, con la misma lista y frescura que la revisión humana.

El `dueAt` de pagos y mora sale del calendario que fijó `CREAR`, nunca del mensaje. Cada contrato tiene a lo sumo una transacción en vuelo: si llega otra operación mientras tanto, el trabajo falla con `OperacionEnCurso` y la cola lo reintenta. El resultado `EJECUTADA` trae el efecto de los eventos (firmante, período, multa o reparto del depósito) y el estado del arriendo leído en el bloque de la transacción.

## Arquitectura

| Capa | Contenido |
| --- | --- |
| `src/domain` | Modelo, `PoliticaOraculo`, puertos y errores. Sin frameworks ni viem. |
| `src/application` | `AtestarDocumento`, `RevocarAtestacion` y `OperarArriendo`: idempotencia, transacción prefirmada y recuperación tras caídas. |
| `src/infrastructure` | Adaptadores: EIP-712, EAS y `LeaseManager` con viem sobre una sola cuenta (`CuentaOraculo`), PostgreSQL con `pg`, BullMQ con ioredis. |
| `src/contenedor.ts` | Raíz de composición y servidor `GET /salud`. |
| `migraciones/` | SQL versionado del esquema `oraculo`; se aplica al iniciar. |

## Configuración

| Variable | Descripción |
| --- | --- |
| `ORACULO_RPC_URL`, `ORACULO_CHAIN_ID` | Nodo Besu (o anvil) y su chain id; el chain id también es el del dominio EIP-712 del IDP. |
| `ORACULO_EAS`, `ORACULO_ESQUEMA_DOCUMENTO`, `ORACULO_LEASE_MANAGER` | `eas`, `documentSchema` y `leaseManager` de `packages/contracts/deployments/<chainId>.json`. |
| `ORACULO_CLAVE_PRIVADA` | Cuenta con rol `ORACLE` (`ORACULO_KEY` de `infra/besu/red/red.env`). Solo desarrollo; en producción, KMS o HSM. |
| `ORACULO_FIRMANTES_IDP` | Direcciones del IDP separadas por comas (la de `IDP_FIRMANTE_CLAVE_PRIVADA`). |
| `ORACULO_ADMINISTRADORES` | Cuentas custodiadas de los administradores, separadas por comas. Vacía, el oráculo rechaza toda decisión, revocación y operación que exija decisión. |
| `ORACULO_ANTIGUEDAD_MAXIMA_S` | Por defecto 86400. Vale para resultados aprobados y para decisiones del administrador. |
| `ORACULO_PLAZO_REVISION_S` | Antigüedad máxima de un resultado en revisión humana. Por defecto 2592000 (30 días). |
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

Las pruebas de integración levantan anvil, despliegan `DeployGobernanza.s.sol` y crean la base `oraculo_pruebas`. `test/integracion/arriendo.test.ts` recorre el ciclo de vida completo de un arriendo a través de las colas: atestaciones de ambas partes, creación, dos firmas, activación, pago al día, mora, pago con multa, pago de la multa y terminación. Necesitan `anvil` y `forge`, `pnpm infra:up` (o un PostgreSQL y un Redis locales). Sin acceso a la red, usa `FORGE_FLAGS="--use ~/.solc/solc-0.8.29 --offline"`.

`test/unit/mensajes-y-firma.test.ts` verifica las firmas de los ejemplos del contrato:

- la del vector compartido con el motor IDP, que también se comprueba en `services/idp/tests/unit/test_vector_oraculo.py`;
- las del administrador en la revisión humana y en la revocación;
- las decisiones del administrador sobre las operaciones del arriendo (`test/unit/arriendo-mensajes.test.ts`).

## Próximos incrementos

1. Cuenta del oráculo respaldada por un KMS o HSM. Solo el atestador original puede revocar, así que la cuenta actual debe seguir disponible para revocar lo que firmó.
2. Vigilante de mora: con el calendario guardado, el oráculo puede marcar la mora sin esperar a la API.
