# packages/contracts: Contratos inteligentes (Solidity + Foundry)

Contratos del OE3 para Hyperledger Besu (QBFT, EVM `cancun`). Solidity 0.8.29, OpenZeppelin 5.6 y Ethereum Attestation Service (EAS) 1.9.

## Contratos

| Contrato | Responsabilidad |
| --- | --- |
| `AccessManager` (OpenZeppelin) | Gobernanza on-chain: roles `ADMIN_ROLE` (Administrador BEMANI), `ORACLE` y, solo con el módulo de pagos, `GUARANTEE_MINTER` |
| `SchemaRegistry` + `EAS` | Registro del esquema `DocumentoValidado(bytes32 docHash, uint8 docType, uint16 score, bytes32 modelVersion)` y atestaciones ([ADR 0007](../../docs/adr/0007-atestaciones-eas-eip712.md)) |
| [`OracleAttesterResolver`](src/OracleAttesterResolver.sol) | Resolver del esquema: solo cuentas con rol `ORACLE` pueden atestar o revocar |
| [`GuaranteeToken`](src/GuaranteeToken.sol) | Token ERC-20 de garantía simulado (2 decimales, 1 unidad = USD 0,01); solo lo emite el `LeaseManager`. Solo se despliega con el módulo de pagos (`PAGOS_HABILITADOS=true`, [ADR 0030](../../docs/adr/0030-cadena-como-registro-y-pagos-como-trabajo-futuro.md)) |
| [`LeaseManager`](src/LeaseManager.sol) | Máquina de estados del arriendo y firmas EIP-712: el registro de cada contrato aprobado. Con el módulo de pagos, además custodia el depósito y registra pagos, mora y liquidación. Cada arriendo es un ERC-721 intransferible (ERC-5192). Actualizable (UUPS) solo por el Administrador ([ADR 0011](../../docs/adr/0011-lease-manager-unico.md)) |

## Ciclo de vida

| Función (rol `ORACLE`) | De → a | Qué valida |
| --- | --- | --- |
| `createLease(terms, schedule, attestationUids)` | — → Validated | Términos coherentes (hasta 600 períodos); un vencimiento por período, creciente y dentro del plazo; atestaciones vigentes del esquema, al menos una por parte, ninguna de terceros |
| `sign(leaseId, signature)` | Validated → Signed | Firma EIP-712 del arrendador y del arrendatario sobre los términos y el calendario |
| `activate(leaseId)` | Signed → Active | Emite el token del arriendo al arrendador. Con el módulo de pagos, además registra el depósito (emite token de garantía en custodia) |
| `recordPayment(leaseId, dueAt, paidAt)` | Active/Delinquent → Active | Solo con pagos. Pago del siguiente período: `dueAt` debe ser el del calendario y `paidAt` no puede ser futuro; fuera del plazo de gracia acumula multa (`lateFeeBps`, tope 20%) |
| `markDelinquent(leaseId, dueAt)` | Active → Delinquent | Solo con pagos. Que `dueAt` sea el del período pendiente en el calendario y que su plazo de gracia haya vencido |
| `settleDebt(leaseId, amount)` | — | Solo con pagos. Pago de multas registrado fuera de la cadena |
| `terminate(leaseId, reason)` | Active/Delinquent → Terminated | Fin de plazo solo tras `endsAt`. Sin pagos solo registra el motivo. Con pagos, suma a la deuda el canon de los períodos vencidos e impagos (evento `UnpaidRentCharged`); el arrendador recibe min(depósito, canon impago + multas), el resto vuelve al arrendatario y lo que el depósito no cubre queda en `debt` |

El estado Borrador existe solo off-chain. El calendario de vencimientos lo calcula la API con la política vigente al crear el contrato. Desde la 0.15.0 queda guardado en el `LeaseManager` y las partes lo firman con los términos: el contrato verifica con él cada `dueAt` y calcula el canon impago al terminar ([ADR 0026](../../docs/adr/0026-calendario-on-chain-y-canon-impago.md)). Las consultas `getSchedule(leaseId)` y `outstanding(leaseId)` muestran el calendario y lo que se debe hoy.

### Módulo de pagos (ADR 0030)

Por defecto el `LeaseManager` es solo el registro de cada contrato aprobado: se inicializa sin token de garantía (`address(0)`) y `paymentsEnabled()` devuelve `false`. Activar no custodia nada, terminar no liquida y las funciones marcadas «solo con pagos» revierten con `PaymentsDisabled`. El modo se fija al inicializar. Para el módulo completo, despliega con `PAGOS_HABILITADOS=true` ([ADR 0030](../../docs/adr/0030-cadena-como-registro-y-pagos-como-trabajo-futuro.md)).

## Uso

```bash
pnpm install                 # instala OpenZeppelin, EAS y forge-std
forge build
forge test                   # unitarias, fuzz e invariantes
forge coverage --no-match-coverage "(script|test)"

# Despliegue (nodo local o red Besu)
BEMANI_ADMIN=0x... ORACLE_ADDRESS=0x... forge script script/DeployGobernanza.s.sol \
  --rpc-url $BESU_RPC_URL --broadcast --private-key $DEPLOYER_KEY
# Con el módulo de pagos: PAGOS_HABILITADOS=true (por defecto false, ADR 0030)
# Las direcciones quedan en deployments/<chainId>.json, con paymentsEnabled
```

En la red Besu local, `infra/besu/red.sh desplegar` ejecuta este despliegue con las cuentas generadas y `red.sh verificar` comprueba los roles ([infra/besu](../../infra/besu/README.md)).

## Calidad y seguridad

- 55 pruebas (v0.19.0): 49 unitarias, 2 fuzz (512 corridas; 2048 en CI) y 4 invariantes del módulo de pagos (custodia = depósitos vigentes, oferta = depósitos activados, liquidación = min(depósito, canon impago + multas), conservación del token). De las unitarias, 8 cubren el modo registro (`LeaseManagerRegistro.t.sol`).
- Cobertura de `src/`: 99,4% de líneas (169 de 170), 98,6% de sentencias, 91,2% de ramas y 100% de funciones.
- Slither 0.11 (102 detectores): sin hallazgos altos ni medios. Hallazgos informativos aceptados: uso de `block.timestamp` (granularidad de días, por diseño), llamadas externas en bucle a EAS (contrato de confianza, lista acotada por el oráculo) y `assembly` para el almacenamiento ERC-7201.
- Ningún dato personal on-chain ([ADR 0005](../../docs/adr/0005-datos-personales-off-chain.md)): solo hashes, direcciones seudónimas, montos y fechas.
