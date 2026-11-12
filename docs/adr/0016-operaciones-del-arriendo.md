# ADR 0016: Operaciones del arriendo en el oráculo, con decisiones firmadas y calendario fijado al crear

- Estado: Aceptada; el punto 3 se amplía en la [ADR 0026](0026-calendario-on-chain-y-canon-impago.md): el calendario se guarda on-chain, las partes lo firman y el contrato verifica cada `dueAt`
- Fecha: 2026-10-23

## Contexto

El `LeaseManager` (ADR 0011) expone siete funciones con el rol ORACLE:

- `createLease`;
- `sign`;
- `activate`;
- `recordPayment`;
- `markDelinquent`;
- `settleDebt`;
- `terminate`.

Hasta la versión 0.4.0 el oráculo solo atestaba y revocaba documentos en EAS, así que ningún arriendo llegaba a la cadena.

Tres de esas funciones no son idempotentes on-chain:

- dos `createLease` con los mismos términos crean dos arriendos;
- dos `recordPayment` registran dos períodos;
- dos `settleDebt` descuentan la deuda dos veces.

Además, `recordPayment` y `markDelinquent` reciben el vencimiento (`dueAt`) del período como parámetro. Si la API lo enviara en cada operación, una API comprometida podría adelantar un vencimiento para marcar mora o cobrar una multa indebida.

La regla 2 de gobernanza exige que el oráculo solo escriba con un resultado firmado por el motor IA o una decisión firmada de un administrador. Esa regla no decía qué respalda la firma del contrato por las partes ni la mora automática.

## Decisión

1. **Un mensaje para las siete operaciones.** La API envía `oraculo.operar-arriendo` (trabajo `operar-arriendo`) por la misma cola `oraculo.atestaciones`, que se consume de a uno para respetar el orden de nonce (ADR 0014). Cada operación corresponde a una función del contrato:

   | Operación | Función | Qué la respalda |
   | --- | --- | --- |
   | `CREAR` | `createLease` | Atestaciones vigentes del oráculo para ambas partes, que el contrato verifica (regla 1) |
   | `FIRMAR` | `sign` | Firma EIP-712 `LeaseSignature` de la parte, que el contrato verifica |
   | `ACTIVAR` | `activate` | Decisión firmada del administrador: confirma el depósito recibido fuera de la cadena |
   | `REGISTRAR_PAGO` | `recordPayment` | Decisión firmada del administrador |
   | `MARCAR_MORA` | `markDelinquent` | Vencimiento del calendario fijado al crear; el contrato verifica el plazo de gracia con la hora del bloque |
   | `LIQUIDAR_DEUDA` | `settleDebt` | Decisión firmada del administrador |
   | `TERMINAR` | `terminate` | Decisión firmada del administrador |

2. **Decisión del administrador con EIP-712.** El administrador firma `DecisionArriendo(string operacionId, uint256 leaseId, uint8 operacion, bytes32 parametrosHash, bytes32 motivoHash, uint64 decididoEn)`:
   - con el dominio `GobernanzaBEMANI` v1 de la ADR 0015;
   - `parametrosHash` es el keccak-256 de los parámetros de la llamada on-chain codificados con `abi.encode`, sin el `leaseId`:
     - `ACTIVAR`: ninguno;
     - `REGISTRAR_PAGO`: `(uint32 periodo, uint64 pagadoEn)`;
     - `LIQUIDAR_DEUDA`: `(uint128 monto)`;
     - `TERMINAR`: `(uint8 motivo)`;
   - la firma vale para una sola operación (`operacionId`) de un solo arriendo (`leaseId`) y con esos parámetros;
   - el oráculo aplica la lista `ORACULO_ADMINISTRADORES` y la frescura de la ADR 0015.

   `CREAR` no lleva decisión. Los términos no obligan a nadie hasta que ambas partes los firman, y el contrato ya exige las atestaciones de las dos.
3. **Calendario fijado al crear.** `CREAR` trae `calendario`, con un vencimiento por período en segundos Unix:
   - en orden creciente;
   - dentro del plazo del arriendo;
   - tantos como períodos.

   El oráculo lo guarda, y ese calendario es la única fuente del `dueAt` de pagos y mora. La API lo calcula con la política vigente al crear el contrato, y ya no envía `dueAt` en cada operación.
4. **Idempotencia por `operacionId`.** La API asigna un `operacionId` a cada operación de negocio y lo repite en cada reintento. Se aplica el mismo ciclo que en las atestaciones (ADR 0014 y 0015):
   - la transacción se firma y se persiste antes de difundirse;
   - los estados son PENDIENTE, CONFIRMADA y RECHAZADA;
   - un rechazo sin efecto en la cadena se evalúa otra vez si llega de nuevo;
   - el mismo `operacionId` con otro contenido se rechaza con `CONFLICTO_DE_OPERACION`, sin tocar lo registrado.
5. **Protección contra duplicados con otro `operacionId`:**
   - una sola transacción en vuelo por contrato, garantizada por un índice único parcial. Si otra operación del contrato está PENDIENTE, la nueva falla con un error transitorio y la cola la reintenta;
   - un solo arriendo por contrato, garantizado por otro índice único parcial sobre `CREAR`;
   - `REGISTRAR_PAGO` y `MARCAR_MORA` traen el `periodo`, y el oráculo lo compara con `paidPeriods` on-chain antes de firmar;
   - la máquina de estados del contrato protege `FIRMAR`, `ACTIVAR`, `MARCAR_MORA` y `TERMINAR`;
   - `LIQUIDAR_DEUDA` solo se protege por `operacionId`, y el contrato limita el monto a la deuda (`DebtExceeded`).
6. **Resultados para la API.** El oráculo publica `oraculo.resultado-operacion` en la cola `api.resultados-oraculo`, con dos estados:
   - `EJECUTADA`, que lleva:
     - `leaseId`, `txHash` y `bloque`;
     - el efecto leído de los eventos: firmante, período, multa o reparto del depósito;
     - el estado del arriendo leído en ese bloque: estado, períodos pagados y deuda;
     - el administrador que lo autorizó;
   - `RECHAZADA`, que lleva el motivo.
7. **Contrato público.** Se añaden:
   - `POST /v1/contratos/{contratoId}/activacion`, para que el administrador confirme el depósito;
   - `POST /v1/contratos/{contratoId}/pagos-multa`, para el pago de multas acumuladas;
   - el estado on-chain del contrato: períodos pagados y deuda;
   - los estados de pago `PENDIENTE_APROBACION` y `RECHAZADO`;
   - el webhook `contrato.validado`, cuando el arriendo queda registrado on-chain.

   La regla 2 de gobernanza se amplía con la firma de las partes y la mora del calendario.

## Alternativas descartadas

- **Un esquema por operación:** siete mensajes y siete tipos de trabajo, sin validar más que un esquema con una rama por operación.
- **Decisión del administrador también en `CREAR`:** repite lo que el contrato ya exige con las atestaciones y las firmas de ambas partes, y suma un paso humano a cada contrato.
- **`dueAt` enviado por la API en cada pago o mora**, como decía `packages/contracts/README.md`: deja el vencimiento en manos de quien envía la operación, en el momento en que más interesa alterarlo.
- **Una clave lógica de idempotencia calculada por el oráculo:** los pagos de multas no tienen una clave natural. La serialización por contrato y el estado on-chain cubren el resto de las operaciones.
- **Leer el vencimiento y la gracia del contrato on-chain:** el contrato no guarda el calendario, y agregarlo exige actualizar el `LeaseManager` por UUPS.

## Consecuencias

- **Toda escritura con efecto económico se apoya en una firma verificable.** Activar, pagar, liquidar deuda y terminar llevan la firma de un administrador autorizado, atada a una operación, un arriendo y sus parámetros.
- **El calendario no se corrige después de crear el arriendo.** Un error exige terminar el arriendo y crear otro.
- **La API necesita el `leaseId`** del resultado de `CREAR`, para que las partes firmen `LeaseSignature` y el administrador firme sus decisiones.
- **Las operaciones de un mismo contrato se serializan.** Cada contrato tiene a lo sumo una transacción en vuelo. Entre contratos ya había un solo trabajo a la vez.
- **La aprobación de pagos y terminaciones queda en la API.** Cuando una parte los solicita, quedan pendientes hasta la decisión del administrador. Ese flujo se implementa con la API.
- **Mejora futura: un vigilante de mora en el oráculo.** Con el calendario guardado, el propio oráculo puede marcar la mora sin esperar a la API.
