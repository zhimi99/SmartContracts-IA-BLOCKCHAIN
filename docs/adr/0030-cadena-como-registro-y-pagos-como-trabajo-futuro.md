# ADR 0030: La cadena como registro de contratos aprobados; el módulo de pagos queda apagado como trabajo futuro

- Estado: Aceptada
- Fecha: 2026-12-04
- Relacionada con: la [ADR 0011](0011-lease-manager-unico.md) (un solo `LeaseManager`), la [ADR 0016](0016-operaciones-del-arriendo.md) (operaciones del arriendo en el oráculo), la [ADR 0019](0019-contratos-y-pagos-en-la-api.md) (contratos y pagos en la API) y la [ADR 0026](0026-calendario-on-chain-y-canon-impago.md) (canon impago contra el depósito). No las reemplaza: deja su parte económica detrás de un interruptor apagado.

## Contexto

El módulo nació con dos usos de la blockchain:

1. **Registro.** Atestar en EAS cada documento que valida la IA y registrar en el `LeaseManager` cada contrato aprobado: términos, calendario, firmas de las partes, activación y terminación.
2. **Dinero.** Custodiar el depósito como un token ERC-20 de garantía simulado (`GuaranteeToken`), registrar los pagos del canon, marcar la mora, acumular multas y liquidar el depósito al terminar.

El 2026-12-04 Christian decidió el alcance: la plataforma usa el motor de IA para validar los documentos y la blockchain para los contratos inteligentes, pero **todavía no quiere usar la cadena como registro de dinero**. La red debe ser solo el lugar donde se agrega un bloque por cada contrato nuevo aprobado o aceptado.

Además:

- El dinero era simulado: el token no tenía valor real y los pagos llegaban por fuera del sistema. Esa parte agregaba superficie de ataque y preguntas del tribunal (la auditoría v0.13.0 encontró en ella su único hallazgo alto, H-01) sin aportar a los objetivos de la tesis.
- Borrar el código perdería trabajo probado (custodia, liquidación, invariantes) que sirve como trabajo futuro.

## Decisión

El módulo de pagos queda **apagado por defecto** detrás de un interruptor en cada componente. Se conserva el código, que se puede encender sin cambiarlo.

| Componente | Interruptor (por defecto) | Con el módulo apagado |
| --- | --- | --- |
| Contratos (`DeployGobernanza.s.sol`) | `PAGOS_HABILITADOS` (`false`) | No se despliega `GuaranteeToken` ni el rol `GUARANTEE_MINTER`. El `LeaseManager` se inicializa con el token en `address(0)` y el oráculo solo recibe permiso para `createLease`, `sign`, `activate` y `terminate` |
| `LeaseManager` | Token de garantía en `initialize` (`address(0)`) | Ver la tabla siguiente. `paymentsEnabled()` informa el modo |
| Oráculo | `ORACULO_PAGOS_HABILITADOS` (`false`) | Rechaza `REGISTRAR_PAGO`, `MARCAR_MORA` y `LIQUIDAR_DEUDA` con el motivo nuevo `PAGOS_DESHABILITADOS`, sin firmar ninguna transacción |
| API | `API_PAGOS_HABILITADOS` (`false`) | `registrarPago` y `registrarPagoMulta` responden 409 con el problema `pagos-deshabilitados`. Un administrador puede rechazar una solicitud de pago anterior, pero no aprobarla. La vigilancia de mora no corre. Cada `Contrato` informa `pagosHabilitados` |
| Módulo React y consola | Lo que diga la API en `pagosHabilitados`; en modo simulado, `VITE_PAGOS_HABILITADOS` (vacío = apagado) | No muestra pagos, multas, deuda ni mora. La activación pide la entrada en vigencia del contrato, no el depósito |
| Pila local | `API_PAGOS_HABILITADOS` y `ORACULO_PAGOS_HABILITADOS` en `false`; `red.sh desplegar` usa `PAGOS_HABILITADOS` | La demo termina con el contrato activo on-chain |

Qué hace el `LeaseManager` en cada modo:

| Función | Registro (por defecto) | Con pagos |
| --- | --- | --- |
| `createLease` | Registra términos, calendario y atestaciones de ambas partes | Igual |
| `sign` | Verifica la firma EIP-712 de cada parte sobre términos y calendario | Igual |
| `activate` | Emite el token ERC-721 intransferible del arriendo. No custodia nada: `LeaseActivated` informa un depósito de 0 | Además emite el depósito en `GuaranteeToken` bajo custodia |
| `terminate` | Registra la terminación y su motivo: `LeaseTerminated` con 0 y 0. `EndOfTerm` sigue exigiendo el plazo cumplido | Cobra del depósito el canon impago y las multas (ADR 0026) |
| `recordPayment`, `markDelinquent`, `settleDebt` | Revierten con `PaymentsDisabled` | Registran pagos, mora y multas |
| `outstanding` | Devuelve ceros | Lo que se debe hoy |

El modo del contrato se fija al inicializarlo y no se cambia después. Así la cadena misma prueba que no custodia valor: no basta con confiar en el oráculo ni en la API. La defensa queda en capas: la API no pide la operación, el oráculo la rechaza, el `AccessManager` no da permiso al oráculo y el contrato revierte.

Los términos económicos (canon, depósito y calendario) siguen en el `createLease`, porque forman parte del contrato que las partes aceptan y firman. Son montos y fechas, no datos personales ([ADR 0005](0005-datos-personales-off-chain.md)), y el contrato no los usa para mover nada.

## Estado del hallazgo H-01

H-01 (el depósito no cubría el canon impago al terminar) se corrigió en la v0.15.0 ([ADR 0026](0026-calendario-on-chain-y-canon-impago.md)). Con el módulo apagado, **H-01 no aplica**: no hay depósito en custodia ni liquidación. La corrección y su invariante se conservan, y siguen probándose, para cuando se encienda el módulo.

## Alternativas descartadas

- **Borrar el módulo de pagos.** Es más simple, pero pierde la custodia, la liquidación y sus pruebas, que son la base del trabajo futuro. Además obliga a rehacer el ABI cuando se retome.
- **Apagarlo solo fuera de la cadena (API y oráculo).** El `LeaseManager` seguiría emitiendo el token de garantía al activar. La cadena no podría probar por sí misma que no custodia valor.
- **Un segundo contrato `LeaseRegistry` sin pagos.** Duplica la máquina de estados, las firmas y las atestaciones. Un solo `LeaseManager` con el modo fijado al inicializar mantiene la [ADR 0011](0011-lease-manager-unico.md).
- **Un indicador nuevo en el almacenamiento.** Sería otra variable que mantener alineada con el token. La ausencia del token ya dice que no hay pagos, y no cambia la disposición del almacenamiento.
- **Una variable propia en la consola para el modo local.** Podría contradecir a la API. La consola lee `pagosHabilitados` de cada contrato; solo el modo simulado, que no tiene API, usa `VITE_PAGOS_HABILITADOS`.

## Consecuencias

- Por defecto la blockchain tiene un uso claro ante el tribunal: un registro inmutable de documentos validados por la IA y de contratos aprobados por ambas partes.
- El pago con token pasa a trabajo futuro en la tesis. Se enciende con los tres interruptores y un despliegue nuevo con `PAGOS_HABILITADOS=true`. Los tres deben coincidir; `red.sh verificar` comprueba que el `LeaseManager` coincida con el despliegue.
- Un `LeaseManager` ya desplegado con pagos no cambia de modo: se vuelve a desplegar, como en el caso «La cadena se reinició» de [`infra/local`](../../infra/local/README.md).
- Pruebas:
  - Foundry pasa de 47 a 55 pruebas. `LeaseManagerRegistro.t.sol` cubre el modo registro: despliegue sin token, permisos del oráculo, ciclo de vida sin custodia, terminación sin liquidación, `outstanding` en cero y `PaymentsDisabled` aunque el administrador conceda el permiso por error.
  - Las pruebas e invariantes del módulo de pagos siguen corriendo con el módulo encendido, igual que la integración del oráculo contra anvil y el flujo de contratos de la API.
  - Se agregan pruebas del rechazo `PAGOS_DESHABILITADOS` en el oráculo, del 409 y de la vigilancia de mora apagada en la API, y del contrato sin pagos en el módulo React y en la prueba de punta a punta de la consola.
- El mensaje interno `oraculo.resultado-operacion` admite el motivo `PAGOS_DESHABILITADOS`, y el esquema `Contrato` de la API agrega `pagosHabilitados`. Ambos cambios son aditivos.
- La consola en modo simulado vuelve a sembrar (`gobernanza.simulador.v5`). Sin pagos, `bemani-torre-c-305` queda activo en lugar de en mora.

## Actualización (2026-12-07, v0.20.0)

Con el módulo de pagos apagado, la interfaz tampoco muestra depósito, día de pago ni calendario de vencimientos, y los formularios no los piden: el contrato envía un depósito de cero y fija sus períodos desde el día de inicio. El contrato de la API no cambia; los campos siguen siendo obligatorios para que el módulo de pagos pueda encenderse sin migraciones. El módulo React recibe la propiedad `pagosHabilitados`, apagada por omisión.
