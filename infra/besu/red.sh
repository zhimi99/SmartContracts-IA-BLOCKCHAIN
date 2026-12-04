#!/usr/bin/env bash
# Operación de la red Besu QBFT local. Uso: infra/besu/red.sh <comando>
#
#   generar [--forzar]      claves, génesis y permisos en infra/besu/red (requiere uv)
#   iniciar [--explorador]  levanta los 4 validadores (y Blockscout con --explorador)
#   esperar                 espera a que los 4 nodos tengan 3 pares y produzcan bloques
#   desplegar               despliega los contratos con la cuenta desplegador (requiere forge)
#   verificar               prueba de humo: roles on-chain y permisionamiento de cuentas
#   detener                 baja la red y borra la cadena
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RAIZ="$(cd "$DIR/../.." && pwd)"
RED="$DIR/red"
COMPOSE=(docker compose -f "$DIR/docker-compose.yml" --env-file "$RED/red.env")
RPC="http://127.0.0.1:8545"
PUERTOS=(8545 8546 8547 8548)

rpc() { # rpc <puerto> <método> [params-json]
  curl -sf -X POST -H 'Content-Type: application/json' \
    --data "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"$2\",\"params\":${3:-[]}}" \
    "http://127.0.0.1:$1" | jq -r '.result | if type == "string" then . else tojson end'
}

cargar_env() {
  [[ -f "$RED/red.env" ]] || { echo "Falta $RED/red.env: ejecuta '$0 generar'" >&2; exit 1; }
  set -a; source "$RED/red.env"; set +a
}

generar() {
  uv run --quiet "$DIR/generar_red.py" --salida "$RED" "$@"
}

iniciar() {
  cargar_env
  if [[ "${1:-}" == "--explorador" ]]; then
    "${COMPOSE[@]}" --profile explorador up -d
  else
    "${COMPOSE[@]}" up -d
  fi
}

estado() {
  for puerto in "${PUERTOS[@]}"; do
    echo "  :$puerto pares=$(rpc "$puerto" net_peerCount 2>/dev/null || echo sin-respuesta)" \
      "bloque=$(rpc "$puerto" eth_blockNumber 2>/dev/null || echo sin-respuesta)" >&2
  done
}

esperar() {
  local limite=$((SECONDS + ${ESPERA_SEGUNDOS:-300}))
  for puerto in "${PUERTOS[@]}"; do
    until pares=$(rpc "$puerto" net_peerCount 2>/dev/null) && [[ $((pares)) -ge 3 ]]; do
      (( SECONDS < limite )) || { echo "Nodo :$puerto sin 3 pares a tiempo" >&2; estado; exit 1; }
      sleep 2
    done
  done
  local inicial; inicial=$(( $(rpc 8545 eth_blockNumber) ))
  until (( $(rpc 8545 eth_blockNumber) >= inicial + 2 )); do
    (( SECONDS < limite )) || { echo "La red no produce bloques" >&2; exit 1; }
    sleep 1
  done
  echo "Red lista: 4 validadores con 3 pares cada uno, bloque $(( $(rpc 8545 eth_blockNumber) ))"
  echo "Validadores QBFT: $(rpc 8545 qbft_getValidatorsByBlockNumber '["latest"]')"
}

desplegar() {
  cargar_env
  cd "$RAIZ/packages/contracts"
  # Módulo de pagos (ADR 0030): apagado salvo PAGOS_HABILITADOS=true; sin él no se despliega el token de garantía.
  BEMANI_ADMIN="$ADMIN_ADDRESS" ORACLE_ADDRESS="$ORACULO_ADDRESS" PAGOS_HABILITADOS="${PAGOS_HABILITADOS:-false}" \
    forge script script/DeployGobernanza.s.sol --rpc-url "$RPC" --broadcast \
    --private-key "$DESPLEGADOR_KEY" --legacy --with-gas-price 1gwei --slow ${FORGE_FLAGS:-}
  echo "Direcciones en packages/contracts/deployments/${CHAIN_ID}.json (pagos: ${PAGOS_HABILITADOS:-false})"
}

verificar() {
  cargar_env
  local despliegue="$RAIZ/packages/contracts/deployments/${CHAIN_ID}.json"
  local manager leases
  manager=$(jq -r .accessManager "$despliegue")
  leases=$(jq -r .leaseManager "$despliegue")

  [[ "$(cast call "$manager" 'hasRole(uint64,address)(bool,uint32)' 1 "$ORACULO_ADDRESS" --rpc-url "$RPC" | head -1)" == "true" ]] \
    || { echo "El oráculo no tiene el rol ORACLE" >&2; exit 1; }
  [[ "$(cast call "$manager" 'hasRole(uint64,address)(bool,uint32)' 0 "$ADMIN_ADDRESS" --rpc-url "$RPC" | head -1)" == "true" ]] \
    || { echo "El administrador BEMANI no tiene ADMIN_ROLE" >&2; exit 1; }
  [[ "$(cast call "$manager" 'hasRole(uint64,address)(bool,uint32)' 0 "$DESPLEGADOR_ADDRESS" --rpc-url "$RPC" | head -1)" == "false" ]] \
    || { echo "El desplegador conserva ADMIN_ROLE" >&2; exit 1; }
  [[ "$(cast call "$leases" 'name()(string)' --rpc-url "$RPC")" != "" ]] \
    || { echo "LeaseManager no responde" >&2; exit 1; }
  local pagos; pagos=$(jq -r .paymentsEnabled "$despliegue")
  [[ "$(cast call "$leases" 'paymentsEnabled()(bool)' --rpc-url "$RPC")" == "$pagos" ]] \
    || { echo "El LeaseManager no coincide con el despliegue en el módulo de pagos" >&2; exit 1; }
  echo "Roles on-chain correctos; módulo de pagos: $pagos"

  # Una cuenta fuera de la lista no puede transaccionar aunque tenga saldo.
  local intrusa intrusa_dir
  intrusa="0x$(openssl rand -hex 32)"
  intrusa_dir=$(cast wallet address --private-key "$intrusa")
  cast send "$intrusa_dir" --value 1ether --private-key "$DESPLEGADOR_KEY" \
    --rpc-url "$RPC" --legacy --gas-price 1gwei > /dev/null
  if salida=$(cast send "$DESPLEGADOR_ADDRESS" --value 1 --private-key "$intrusa" \
    --rpc-url "$RPC" --legacy --gas-price 1gwei 2>&1); then
    echo "Una cuenta no autorizada pudo enviar una transacción" >&2; exit 1
  fi
  echo "Permisionamiento de cuentas activo: $(grep -oiE '[^:]*not authorized[^"]*' <<< "$salida" | head -1)"
}

detener() {
  "${COMPOSE[@]}" --profile explorador down --remove-orphans
}

comando="${1:-}"; shift || true
case "$comando" in
  generar|iniciar|esperar|desplegar|verificar|detener) "$comando" "$@" ;;
  *) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
