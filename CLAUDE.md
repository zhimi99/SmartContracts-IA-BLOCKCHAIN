# Guía del repositorio

Monorepo del módulo de gobernanza (tesis de maestría). Leer `docs/arquitectura/README.md` y `docs/adr/` antes de cambiar la arquitectura.

- Idioma de documentación, dominio y mensajes: español. Identificadores técnicos estándar (HTTP, Solidity) en inglés cuando sea la convención.
- `packages/api-contract/openapi.yaml` es la fuente de verdad de la API; todo cambio de endpoint o evento empieza ahí y debe pasar `pnpm --filter @gobernanza/api-contract lint` y `test`.
- Nunca datos personales on-chain (ADR 0005). Nunca secretos en el repo; usar `.env` a partir de `.env.example`.
- La API sigue arquitectura hexagonal (ADR 0003): el dominio no importa NestJS, Prisma ni viem.
- Una decisión de arquitectura nueva o revertida se registra como ADR nueva.
