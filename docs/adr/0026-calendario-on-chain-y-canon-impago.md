# ADR 0026: Calendario on-chain firmado por las partes y cobro del canon impago contra el depósito

- Estado: Aceptada
- Fecha: 2026-11-12
- Relacionada con: la [ADR 0011](0011-lease-manager-unico.md) (un solo `LeaseManager`, UUPS), la [ADR 0016](0016-operaciones-del-arriendo.md) (calendario fijado al crear), la [ADR 0018](0018-custodia-cifrado-y-huella.md) (cuentas custodiadas) y la [ADR 0019](0019-contratos-y-pagos-en-la-api.md) (contratos y pagos en la API)

## Contexto

La auditoría interna sobre la versión 0.13.0 encontró dos defectos en la liquidación del arriendo:

- **H-01, severidad alta.** `debt` solo acumulaba multas por pago tardío, y `markDelinquent` cambiaba el estado sin sumar el canon vencido. Al terminar, el contrato cobraba del depósito solo las multas. Con un canon de USD 450, un depósito de USD 900 y tres meses sin pagar, terminar por incumplimiento devolvía los USD 900 al arrendatario y nada al arrendador. Una prueba de concepto en Foundry lo confirmó.
- **H-04, severidad media.** `dueAt` y `paidAt` eran parámetros que enviaba el oráculo. El oráculo tomaba `dueAt` del calendario fijado al crear (ADR 0016), pero el contrato no lo verificaba. Con un `dueAt` corrido, un pago con 40 días de atraso se podía registrar sin multa, y nada impedía un `paidAt` futuro.

Para cobrar el canon impago, el contrato tiene que saber qué períodos ya vencieron. El calendario no se puede derivar de `startsAt` y `periods`: la API vence cada período el día `diaDePago` de cada mes calendario (ADR 0019), así que los intervalos no son iguales.

## Decisión

1. **El calendario se guarda on-chain.**
   - `createLease(terms, schedule, attestationUids)` recibe el mismo calendario que el oráculo ya validaba: un vencimiento por período, en segundos Unix, en orden estrictamente creciente y dentro de `[startsAt, endsAt]`. Si no cumple, revierte con `InvalidSchedule`.
   - Se guarda en un mapa nuevo al final del almacenamiento ERC-7201 (`schedules`), así que la versión es compatible con una actualización UUPS.
   - Los términos admiten hasta 600 períodos (`MAX_PERIODS`, el mismo tope de la API), y `rent × periods` debe caber en 96 bits. Así el calendario y los recorridos de `terminate` tienen un gas acotado, y las sumas no desbordan.
2. **Las partes firman el calendario.** `LeaseSignature` agrega el campo `uint64[] schedule`, que EIP-712 codifica como el keccak-256 de sus elementos, cada uno en 32 bytes. La API firma con la cuenta custodiada de cada parte el mismo calendario que envió al crear. Desde ahora el calendario decide cuánto se cobra, así que nadie lo puede cambiar sin la firma de las dos partes.
3. **Pagos y mora se verifican contra el calendario (H-04).**
   - `recordPayment` y `markDelinquent` conservan el parámetro `dueAt` para no romper el ABI del oráculo. Ahora debe coincidir con el vencimiento del período pendiente; si no, revierten con `DueDateMismatch(leaseId, esperado)`.
   - `recordPayment` rechaza un `paidAt` posterior al bloque con `PaymentInFuture`.
4. **Al terminar se cobra el canon impago (H-01).**
   - `terminate` cuenta los períodos impagos cuyo vencimiento ya pasó. El vencimiento cuenta desde su propio día; el plazo de gracia solo aplica a la multa. Suma su canon a `debt` y emite `UnpaidRentCharged(leaseId, periods, amount)`.
   - El arrendador recibe min(depósito, canon impago + multas) y el resto vuelve al arrendatario.
   - Lo que el depósito no cubre queda en `debt`, para cobrarlo fuera de la cadena. Por eso, en un arriendo terminado, `debt` (la `deuda` de la API) es ese saldo, que ya no son solo multas.
   - La regla vale para los tres motivos de terminación: el canon vencido se debe aunque el fin sea de mutuo acuerdo.
5. **Consultas para la transparencia.** `getSchedule(leaseId)` devuelve el calendario. `outstanding(leaseId)` devuelve los períodos vencidos e impagos, su canon y la deuda registrada; en un arriendo vigente es lo que `terminate` cobraría en ese bloque.
6. **Pruebas.** Hay pruebas unitarias para el escenario de la auditoría, el canon con multas, el vencimiento del mismo día, el período aún no vencido, el calendario inválido, el `dueAt` distinto y el pago futuro.
   - El fuzz de la liquidación calcula la expectativa aparte del contrato.
   - Una invariante nueva comprueba en cada terminación que el arrendador recibe exactamente min(depósito, canon impago + multas).
   - Una mutación que no imputa el canon hace fallar cuatro pruebas unitarias, el fuzz y la invariante.
   - En el oráculo, una prueba de integración contra anvil termina por incumplimiento con dos meses vencidos y verifica el reparto. También verifica que la firma EIP-712 de viem, con el arreglo, la acepta el contrato.

## Alternativas descartadas

- **Calcular el calendario on-chain a partir de `startsAt` y un intervalo fijo.** No reproduce el calendario de la API, que vence en un día del mes calendario. Calcularlo con aritmética de fechas en Solidity agrega una librería y lógica difícil de auditar.
- **Guardar solo el hash del calendario y pedir el vencimiento con una prueba de Merkle en cada pago.** Ahorra almacenamiento, pero `terminate` necesita recorrer los vencimientos para contar los impagos. Además complica el oráculo sin un ahorro relevante en una red privada.
- **Sumar el canon a la deuda en `markDelinquent`.** La mora se marca una sola vez por episodio: con tres meses impagos se sumaría uno solo. Además, cada pago posterior tendría que descontar lo ya imputado.
- **Quitar `dueAt` de `recordPayment` y `markDelinquent`.** Sería más limpio, pero obliga a cambiar el ABI, el mensaje interno y las pruebas del oráculo sin ganancia de seguridad: el contrato ya rechaza cualquier valor distinto del calendario.

## Consecuencias

- La liquidación del depósito cumple la regla económica del arriendo, y la invariante la protege de regresiones.
- El gas sube en una red privada sin costo por gas. Medido con 12 períodos en `forge test --gas-report`:

  | Función | Mediana antes | Mediana después |
  | --- | --- | --- |
  | `createLease` | 202 365 | 309 848 |
  | `recordPayment` | 28 200 | 32 983 |
  | `terminate` | 62 115 | 79 248 |

- Cambia el ABI de `createLease` y el tipo `LeaseSignature`. El oráculo y la API se actualizan en la misma versión.
- Los arriendos registrados con la versión anterior no tienen calendario on-chain: se vuelve a desplegar el `LeaseManager` en lugar de actualizarlo.
  - El CI despliega desde cero en cada corrida.
  - En una pila local que ya tenía contratos, se sigue el caso «La cadena se reinició» de [`infra/local`](../../infra/local/README.md): `pnpm red:desplegar`, `local.sh detener --borrar` y `local.sh preparar --forzar`.
- El oráculo ya no es la única defensa del `dueAt`: si la API o el oráculo enviaran un vencimiento distinto, la transacción revierte con `DueDateMismatch`.
- Queda fuera de alcance:
  - cobrar el saldo no cubierto por el depósito, que se hace fuera de la cadena;
  - el retardo o la multifirma del administrador que puede actualizar el contrato (H-05).
