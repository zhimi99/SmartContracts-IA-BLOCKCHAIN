# Firmante en Vault (`firmante-eth`)

Plugin de motor de secretos para HashiCorp Vault (y OpenBao) que guarda claves secp256k1 y firma con ellas transacciones de Ethereum. La clave no sale de Vault. Lo usa la cuenta del oráculo ([ADR 0021](../../docs/adr/0021-cuenta-del-oraculo-en-vault.md)), porque Vault Transit no ofrece secp256k1.

## API

Rutas relativas al punto de montaje (`oraculo-eth` en `infra/vault`):

| Ruta | Operación | Política | Descripción |
| --- | --- | --- | --- |
| `config` | `read`, `update` | `admin-oraculo` | `chain_id` (obligatorio), `destinos` (direcciones separadas por comas), `gas_maximo` y `gas_price_maximo` (0 o vacío, sin tope). Una escritura parcial conserva los demás campos |
| `claves/` | `list` | `admin-oraculo` | Nombres de las claves |
| `claves/<nombre>` | `create` | `admin-oraculo` | Genera una clave, o importa `clave_privada` (0x, 32 bytes). Devuelve `direccion`. Una clave existente no se reemplaza |
| `claves/<nombre>` | `read` | `oraculo`, `admin-oraculo` | `direccion`, `creada_en` e `importada`. Nunca la clave |
| `claves/<nombre>` | `delete` | raíz | Elimina la clave |
| `claves/<nombre>/firmar` | `update` | `oraculo` | `chain_id`, `nonce`, `gas`, `gas_price` (decimal), `destino` y `data`. Devuelve `transaccion_firmada`, `hash` y `direccion` |

`firmar` produce una transacción legacy EIP-155 sin valor. La rechaza con 400 si:

- el `chain_id` no es el configurado;
- el destino no está en `destinos`;
- se supera un tope de gas o de `gas_price`;
- faltan datos o tienen un formato inválido.

La firma es determinista (RFC 6979) con S bajo, como la de viem y go-ethereum.

## Estructura

| Ruta | Contenido |
| --- | --- |
| `cmd/firmante-eth` | Ejecutable que Vault arranca como plugin |
| `firmante/backend.go` | Backend y rutas |
| `firmante/ruta_config.go` | Límites de firma del montaje |
| `firmante/ruta_claves.go` | Creación, importación, lectura y firma |
| `firmante/transaccion.go` | RLP mínimo y firma EIP-155 sobre `dcrd/secp256k1` |

## Desarrollo

```bash
cd services/firmante-vault
gofmt -l . && go vet ./...
go test -race -cover ./firmante                      # vectores contra viem y backend con almacenamiento en memoria
go build -o /tmp/plugins/firmante-eth ./cmd/firmante-eth
vault server -dev -dev-root-token-id=raiz -dev-plugin-dir=/tmp/plugins   # registra el plugin automáticamente
```

`firmante/transaccion_test.go` contiene transacciones firmadas por viem con la clave `keccak256("gobernanza/vector-de-prueba/oraculo")`. El plugin debe reproducirlas byte a byte. La imagen de Vault con el plugin, las políticas y el script de operación están en [`infra/vault`](../../infra/vault/README.md).
