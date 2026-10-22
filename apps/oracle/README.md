# apps/oracle: Microservicio oráculo

Se implementa en OE4. Único componente con `ORACLE_ROLE` en la red ([ADR 0008](../../docs/adr/0008-oraculo-unico-escritor.md)).

Responsabilidades:

1. Consumir de la cola los resultados de validación firmados por el motor IA.
2. Verificar la firma EIP-712 y la versión de política.
3. Emitir atestaciones EAS y transacciones sobre `LeaseAgreement` y `Escrow` con viem.
4. Escuchar eventos on-chain y sincronizar el estado con la API.
5. Idempotencia por clave de evento, reintentos con backoff y bitácora de auditoría. Clave privada en HashiCorp Vault.
