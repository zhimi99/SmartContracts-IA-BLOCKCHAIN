# Vault de la cuenta del oráculo

HashiCorp Vault 2.2.1 con el plugin [`firmante-eth`](../../services/firmante-vault/README.md): custodia la clave del oráculo y firma sus transacciones sin entregarla ([ADR 0021](../../docs/adr/0021-cuenta-del-oraculo-en-vault.md)). La operación, el modelo de amenazas y el paso a producción están en [`docs/seguridad/firma-del-oraculo.md`](../../docs/seguridad/firma-del-oraculo.md).

## Archivos

| Archivo | Contenido |
| --- | --- |
| [`Dockerfile`](Dockerfile) | Compila el plugin (Go 1.26, estático) y lo agrega a `hashicorp/vault:2.2.1` con su SHA-256 |
| [`vault.hcl`](vault.hcl) | Configuración de desarrollo: almacenamiento `file`, sin TLS, directorio de plugins |
| [`docker-compose.yml`](docker-compose.yml) | Vault en `127.0.0.1:8200`, con volúmenes de datos y de auditoría |
| [`politicas/oraculo.hcl`](politicas/oraculo.hcl) | El oráculo lee la dirección de su clave y firma |
| [`politicas/admin-oraculo.hcl`](politicas/admin-oraculo.hcl) | El operador configura límites y crea o importa claves; no firma ni borra |
| [`vault.sh`](vault.sh) | `iniciar`, `inicializar`, `configurar`, `clave`, `estado` y `detener` |

## Uso

Requisitos: Docker con Compose v2 y `jq`.

```bash
infra/vault/vault.sh iniciar
infra/vault/vault.sh inicializar     # .secretos/inicio.json: clave de apertura y token raíz (solo desarrollo)
infra/vault/vault.sh configurar      # lee ORACULO_CHAIN_ID, ORACULO_EAS y ORACULO_LEASE_MANAGER de .env
infra/vault/vault.sh clave           # crea la clave, o importa ORACULO_CLAVE_PRIVADA_IMPORTAR; imprime la dirección
infra/vault/vault.sh estado
infra/vault/vault.sh detener         # --borrar elimina los volúmenes y .secretos
```

`configurar` es idempotente. Al cambiar el plugin, registra el nuevo SHA-256 y recarga el montaje. Cada ejecución emite un `secret_id` nuevo para el oráculo, y el anterior sigue siendo válido hasta que se destruya.

## Cómo se prueba

El job «Oráculo (TypeScript)» del CI levanta este Vault con `vault.sh`, importa la cuenta 1 de anvil y corre [`apps/oracle/test/integracion/vault.test.ts`](../../apps/oracle/test/integracion/vault.test.ts). La prueba comprueba:

- las políticas de privilegio mínimo;
- el rechazo de destinos y cadenas no permitidos;
- una atestación EAS de punta a punta firmada por Vault.

Al final, el job verifica que las firmas quedaron en la bitácora de auditoría. Sin Docker, `vault.sh` funciona con el binario local: `VAULT_SIN_DOCKER=1`, `VAULT_ADDR`, `VAULT_PLUGIN_DIR` y `VAULT_AUDITORIA`.
