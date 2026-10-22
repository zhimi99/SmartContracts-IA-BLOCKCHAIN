# apps/api: API del módulo (NestJS)

Se implementa en OE2 a OE4. Contrato: [`packages/api-contract/openapi.yaml`](../../packages/api-contract/openapi.yaml).

Estructura prevista (arquitectura hexagonal, [ADR 0003](../../docs/adr/0003-arquitectura-hexagonal.md)):

```
src/
  domain/          entidades, value objects, reglas y puertos (sin frameworks)
  application/     casos de uso (CrearExpediente, SubirDocumento, FirmarContrato...)
  infrastructure/  adaptadores: http (NestJS), persistence (Prisma), storage (Supabase),
                   auth (JWKS Supabase), ledger (viem), queue (BullMQ), webhooks
prisma/            schema.prisma del esquema "gobernanza"
```
