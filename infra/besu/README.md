# infra/besu: Red Hyperledger Besu QBFT local

La red tiene 4 validadores QBFT y permisionamiento de nodos y de cuentas, según la [ADR 0006](../../docs/adr/0006-besu-qbft.md). Blockscout es opcional.

| Componente | Detalle |
| --- | --- |
| Besu | `hyperledger/besu:26.9.0`, cadena 1337, bloques de 2 s, EVM `cancun`, `zeroBaseFee` |
| Validadores | `besu-1` a `besu-4` (172.16.239.11 a 172.16.239.14). Con 4 validadores, la red tolera la caída de 1 |
| RPC | `besu-1` en `127.0.0.1:8545`, con APIs de depuración, trazas y permisos. `besu-2` a `besu-4` en los puertos 8546 a 8548 |
| Permisos de nodos | Solo los 4 enodes generados pueden conectarse |
| Permisos de cuentas | Solo `desplegador`, `oraculo` y `admin` pueden enviar transacciones. Se suma a la regla on-chain de que solo el oráculo escribe ([ADR 0008](../../docs/adr/0008-oraculo-unico-escritor.md)) |
| Blockscout | Interfaz en `http://localhost:3001` y API en `http://localhost:4000` (perfil `explorador`) |

## Uso

Requisitos: Docker, `uv`, Foundry y `jq`. Antes de desplegar, ejecuta `pnpm install` en la raíz para obtener las dependencias de los contratos.

```bash
infra/besu/red.sh generar                 # claves, génesis y permisos en infra/besu/red/
infra/besu/red.sh iniciar [--explorador]  # 4 validadores (y Blockscout)
infra/besu/red.sh esperar                 # 3 pares por nodo y bloques nuevos
infra/besu/red.sh desplegar               # contratos → packages/contracts/deployments/1337.json
infra/besu/red.sh verificar               # roles on-chain y bloqueo de cuentas no autorizadas
infra/besu/red.sh detener                 # baja la red y borra la cadena
```

- `generar` crea claves nuevas en cada ejecución. La carpeta `red/` está en `.gitignore`, así que ninguna clave entra al repositorio. Las cuentas y sus claves quedan en `red/red.env`.
- Para regenerar la red usa `generar --forzar`. Esto borra la carpeta anterior, así que la cadena existente queda inservible.
- `docker compose stop` conserva el estado de la cadena; `detener` lo borra.

## Génesis QBFT

`generar_red.py` construye el `extraData` como `RLP([vanidad de 32 bytes, validadores, voto vacío, ronda 0, sellos vacíos])`, el mismo formato que `besu rlp encode --type=QBFT_EXTRA_DATA`. Se verificó contra el ejemplo de la documentación de Besu. Las cuentas autorizadas reciben saldo en el génesis. El precio del gas es simbólico (1 gwei) porque `zeroBaseFee` elimina la tarifa base.

## Validación en CI

El job "Red Besu (QBFT)" ejecuta, en cada PR:

1. Genera la red.
2. Valida el compose con el perfil del explorador.
3. Levanta los 4 nodos y espera el consenso.
4. Despliega los contratos.
5. Comprueba los roles y que una cuenta no autorizada, aunque tenga saldo, no pueda transaccionar.

Blockscout se valida solo como configuración, porque levantarlo en CI es pesado.
