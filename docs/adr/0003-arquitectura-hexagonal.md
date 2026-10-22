# ADR 0003: Arquitectura hexagonal en la API

- Estado: Aceptada
- Fecha: 2026-10-22

## Contexto

La API depende de varios proveedores intercambiables: almacenamiento, extractor IA, blockchain, autenticación y colas.

## Decisión

`apps/api` se organiza en `domain` (entidades y reglas puras), `application` (casos de uso) e `infrastructure` (adaptadores NestJS, Prisma, Supabase, viem, BullMQ). El dominio define puertos (`AuthPort`, `StoragePort`, `ExtractorPort`, `LedgerPort`, `EventBusPort`) y no importa frameworks.

## Consecuencias

- Dominio testeable sin infraestructura.
- Cambiar de proveedor (por ejemplo, de API de LLM a modelo local) solo afecta a un adaptador.
- Algo más de código de mapeo entre capas.
