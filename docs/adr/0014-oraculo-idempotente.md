# ADR 0014: Oráculo idempotente con transacción prefirmada, estado en PostgreSQL y mensajes internos versionados

- Estado: Aceptada; el punto 1 lo modifica la [ADR 0015](0015-revision-humana-y-revocacion.md) (un rechazo de política se puede volver a evaluar)
- Fecha: 2026-10-23

## Contexto

El oráculo es el único escritor on-chain (ADR 0008) y consume una cola con entrega al menos una vez (ADR 0009). Un mismo documento puede llegar varias veces, y el proceso puede caer entre enviar una transacción y registrar su resultado. Una atestación duplicada o un documento sin atestar rompen la trazabilidad que la tesis quiere demostrar. Además, la firma del motor IDP (Python) la verifica el oráculo (TypeScript): ambos tienen que codificar el mensaje EIP-712 igual.

## Decisión

1. **Idempotencia por `documentoId`.** Cada documento tiene una fila en `oraculo.atestacion` con la máquina de estados PENDIENTE → CONFIRMADA o RECHAZADA. Un documento confirmado o rechazado no se vuelve a escribir: el oráculo republica su resultado. El mismo `documentoId` con otro `docHash` es un conflicto y no altera lo registrado.
2. **Transacción prefirmada.** El oráculo simula la llamada `attest`, firma la transacción localmente con el nonce pendiente, persiste su hash y sus bytes, y recién entonces la difunde. El reintento difunde los mismos bytes. Solo si el nonce ya se consumió sin que esa transacción tenga recibo, el oráculo firma una nueva.
3. **Simulación antes de firmar.** Si el contrato rechazaría la transacción (por ejemplo, porque la cuenta perdió el rol `ORACLE`), el documento queda RECHAZADO con `TRANSACCION_REVERTIDA` sin gastar gas ni reintentar.
4. **Política del oráculo.** Una atestación requiere las cinco condiciones siguientes:
   - un resultado `APROBADO`;
   - firmado por una dirección de la lista de firmantes del IDP;
   - emitido hace menos de 24 horas;
   - con un desfase de reloj de 2 minutos como máximo;
   - para un receptor distinto de la dirección cero.

   Los resultados en `REVISION_HUMANA` esperan la decisión firmada de un administrador, que se implementa en el siguiente incremento.
5. **Vigencia de la atestación** (`expirationTime`), configurable con `ORACULO_VIGENCIA_DIAS`:
   - 365 días para la cédula y el contrato;
   - 90 días para el rol de pagos, el certificado de propiedad y la planilla de servicios.

   El `LeaseManager` ya rechaza atestaciones vencidas.
6. **Estado en PostgreSQL, en un esquema propio `oraculo`.** Se usa SQL plano con migraciones versionadas que el oráculo aplica al iniciar, con un candado consultivo. La tabla `oraculo.bitacora` es una bitácora de auditoría de solo inserción.
7. **Mensajes internos versionados.** Los mensajes `oraculo.atestar-documento` y `oraculo.resultado-atestacion` tienen JSON Schema en `packages/api-contract/events/internos`. Un vector de prueba firmado por el IDP se verifica en las pruebas de Python y de TypeScript. El IDP devuelve el mensaje firmado tal cual (`mensajeFirmado`), para que nadie recalcule el score ni la fecha.
8. **Un trabajo a la vez por cuenta del oráculo**, para respetar el orden de nonce.

## Alternativas descartadas

- **Consultar EAS por `docHash` antes de atestar:** EAS no indexa por el contenido de la atestación. Haría falta un indexador, y no resuelve la carrera entre dos intentos en vuelo.
- **Guardar el estado en Redis:** no ofrece la durabilidad ni las consultas que exige una bitácora de auditoría.
- **Prisma en el oráculo:** sería un segundo cliente y otro motor de migraciones sobre la misma base, para una sola tabla con su bitácora. Prisma queda para la API, que tiene el modelo de dominio rico.
- **Enviar y luego guardar:** si el proceso cae entre ambos pasos, el reintento crea una segunda atestación.

## Consecuencias

- **Una sola atestación por documento**, aunque haya reintentos, caídas o mensajes repetidos. Lo prueban las pruebas de integración contra anvil, PostgreSQL y Redis.
- **Capacidad limitada a una cuenta firmante**, del orden de un documento por bloque. Basta para el piloto. Para escalar, se usarían varias cuentas `ORACLE` con colas particionadas.
- **Clave del oráculo en una variable de entorno** solo en desarrollo. En producción se sustituye por una cuenta de viem respaldada por un KMS o HSM, sin cambiar el dominio. Vault Transit no firma secp256k1.
