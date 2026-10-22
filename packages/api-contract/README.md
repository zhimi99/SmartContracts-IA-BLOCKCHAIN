# packages/api-contract: Contrato de la API v1

Fuente de verdad de la integración con la plataforma existente.

- [`openapi.yaml`](openapi.yaml): API REST v1 (OpenAPI 3.1) y webhook de eventos de dominio.
- [`events/evento-webhook.schema.json`](events/evento-webhook.schema.json): JSON Schema del evento que recibe el backend, con ejemplos en `events/ejemplos/`.

```bash
pnpm --filter @gobernanza/api-contract lint   # valida OpenAPI con Redocly
pnpm --filter @gobernanza/api-contract test   # valida ejemplos de eventos y su coherencia con OpenAPI
```

Cambios incompatibles solo en una nueva versión (`/v2`).
