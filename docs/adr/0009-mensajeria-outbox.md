# ADR 0009: Comunicación asíncrona con outbox + Redis/BullMQ

- Estado: Aceptada
- Fecha: 2026-10-22

## Contexto

La validación IA y el registro on-chain son operaciones lentas que pueden fallar.

## Decisión

Las operaciones largas responden `202 Accepted`. Los eventos de dominio se escriben en una tabla `OutboxEvent` dentro de la misma transacción y un despachador los publica en colas BullMQ (Redis). Los webhooks se entregan con reintentos y backoff exponencial.

## Consecuencias

- Ningún evento se pierde si cae la IA, la red o la plataforma.
- Los consumidores deben ser idempotentes.
