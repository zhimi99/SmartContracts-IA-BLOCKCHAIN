# packages/api-contract: Contrato de la API v1

Fuente de verdad de la integración con la plataforma existente.

- [`openapi.yaml`](openapi.yaml): API REST v1 (OpenAPI 3.1) y webhook de eventos de dominio. `apps/api` valida los cuerpos de las peticiones con sus esquemas y sus pruebas de integración validan cada respuesta ([ADR 0017](../../docs/adr/0017-api-de-integracion.md)). [`.redocly.lint-ignore.yaml`](.redocly.lint-ignore.yaml) registra las excepciones del linter.
- [`events/evento-webhook.schema.json`](events/evento-webhook.schema.json): JSON Schema del evento que recibe el backend, con ejemplos en `events/ejemplos/`.
- [`events/internos/`](events/internos): mensajes internos entre la API y el oráculo por BullMQ ([ADR 0014](../../docs/adr/0014-oraculo-idempotente.md), [ADR 0015](../../docs/adr/0015-revision-humana-y-revocacion.md) y [ADR 0016](../../docs/adr/0016-operaciones-del-arriendo.md)). El `docHash` es la huella con sal de la API ([ADR 0018](../../docs/adr/0018-custodia-cifrado-y-huella.md)). Los ejemplos llevan firmas EIP-712 reales, que verifican las pruebas:
  - `oraculo.atestar-documento.json` es el vector firmado por el motor IDP, que verifican las pruebas de Python y de TypeScript;
  - `oraculo.atestar-documento.revision.json` y `oraculo.revocar-atestacion.json` llevan además la firma de un administrador;
  - `oraculo.operar-arriendo.*.json` cubren las siete operaciones del `LeaseManager`: la de firmar lleva la firma `LeaseSignature` de una parte, y las de activar, registrar pago, liquidar deuda y terminar llevan la decisión `DecisionArriendo` de un administrador.

```bash
pnpm --filter @gobernanza/api-contract lint   # valida OpenAPI con Redocly
pnpm --filter @gobernanza/api-contract test   # valida ejemplos de eventos, mensajes internos y su coherencia con OpenAPI
```

Cambios incompatibles solo en una nueva versión (`/v2`).
