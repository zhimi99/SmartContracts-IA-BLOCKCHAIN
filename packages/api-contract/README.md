# packages/api-contract: Contrato de la API v1

Fuente de verdad de la integración con la plataforma existente.

- [`openapi.yaml`](openapi.yaml): API REST v1 (OpenAPI 3.1) y webhook de eventos de dominio.
- [`events/evento-webhook.schema.json`](events/evento-webhook.schema.json): JSON Schema del evento que recibe el backend, con ejemplos en `events/ejemplos/`.
- [`events/internos/`](events/internos): mensajes internos entre la API y el oráculo por BullMQ ([ADR 0014](../../docs/adr/0014-oraculo-idempotente.md)). `ejemplos/oraculo.atestar-documento.json` es además el vector de prueba EIP-712 firmado por el motor IDP, que verifican las pruebas de Python y de TypeScript.

```bash
pnpm --filter @gobernanza/api-contract lint   # valida OpenAPI con Redocly
pnpm --filter @gobernanza/api-contract test   # valida ejemplos de eventos, mensajes internos y su coherencia con OpenAPI
```

Cambios incompatibles solo en una nueva versión (`/v2`).
