#!/usr/bin/env bash
# Vault de la cuenta del oráculo (ADR 0021). Uso: infra/vault/vault.sh <comando>
#
#   iniciar      construye la imagen con el plugin firmante-eth y levanta Vault
#   inicializar  inicializa Vault (1 fragmento, solo desarrollo) y lo abre; si ya lo está, solo lo abre
#   configurar   auditoría, plugin, montaje, límites de firma, políticas y AppRole del oráculo
#   clave        crea la clave del oráculo, o importa ORACULO_CLAVE_PRIVADA_IMPORTAR, e imprime su dirección
#   estado       estado de Vault y del montaje
#   detener      baja Vault (los datos quedan en el volumen; «detener --borrar» los elimina)
#
# configurar toma los límites de firma de ORACULO_CHAIN_ID, ORACULO_EAS y ORACULO_LEASE_MANAGER (entorno o .env);
# sin ellos, el plugin no firma hasta que el operador escriba <montaje>/config. Los secretos de
# desarrollo quedan en infra/vault/.secretos (fuera de git): la clave de apertura, el token raíz, y el role_id y
# secret_id del oráculo. Con VAULT_SIN_DOCKER=1 usa el binario vault local y VAULT_ADDR (pruebas sin Docker).
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RAIZ="$(cd "$DIR/../.." && pwd)"
SECRETOS="$DIR/.secretos"
COMPOSE=(docker compose -f "$DIR/docker-compose.yml")
MONTAJE="${VAULT_MONTAJE:-oraculo-eth}"
CLAVE="${VAULT_CLAVE:-oraculo}"

# vault <args>: CLI de Vault dentro del contenedor (o local), con el token raíz si ya existe.
vault_cli() {
  local token=""
  [[ -f "$SECRETOS/inicio.json" ]] && token="$(jq -r .root_token "$SECRETOS/inicio.json")"
  if [[ "${VAULT_SIN_DOCKER:-}" == "1" ]]; then
    VAULT_TOKEN="$token" vault "$@"
  else
    "${COMPOSE[@]}" exec -T -e VAULT_TOKEN="$token" vault vault "$@"
  fi
}

sha_plugin() {
  if [[ "${VAULT_SIN_DOCKER:-}" == "1" ]]; then
    sha256sum "${VAULT_PLUGIN_DIR:?Falta VAULT_PLUGIN_DIR}/firmante-eth" | cut -d' ' -f1
  else
    "${COMPOSE[@]}" exec -T vault cat /vault/plugins/firmante-eth.sha256
  fi
}

iniciar() {
  "${COMPOSE[@]}" up -d --build --wait
}

inicializar() {
  mkdir -p "$SECRETOS" && chmod 700 "$SECRETOS"
  if [[ "$(vault_cli status -format=json | jq -r .initialized)" != "true" ]]; then
    # Un solo fragmento solo en desarrollo. En producción: Shamir 3 de 5 entre custodios o auto-unseal con KMS/HSM.
    (umask 077 && vault_cli operator init -key-shares=1 -key-threshold=1 -format=json > "$SECRETOS/inicio.json")
    echo "Vault inicializado; clave de apertura y token raíz en $SECRETOS/inicio.json" >&2
  fi
  if [[ "$(vault_cli status -format=json | jq -r .sealed)" == "true" ]]; then
    vault_cli operator unseal "$(jq -r '.unseal_keys_b64[0]' "$SECRETOS/inicio.json")" > /dev/null
  fi
  echo "Vault abierto" >&2
}

cargar_env() {
  if [[ -f "$RAIZ/.env" ]]; then
    set -a; source "$RAIZ/.env"; set +a
  fi
}

configurar() {
  cargar_env

  # Bitácora de auditoría: cada petición queda registrada con los valores sensibles en HMAC.
  if ! vault_cli audit list -format=json 2>/dev/null | jq -e 'has("archivo/")' > /dev/null; then
    vault_cli audit enable -path=archivo file file_path="${VAULT_AUDITORIA:-/vault/logs/auditoria.log}" > /dev/null
  fi

  # Vault solo ejecuta el binario cuyo SHA-256 coincide con el registrado.
  vault_cli plugin register -sha256="$(sha_plugin)" secret firmante-eth > /dev/null
  if vault_cli secrets list -format=json | jq -e --arg m "$MONTAJE/" 'has($m)' > /dev/null; then
    vault_cli plugin reload -plugin=firmante-eth > /dev/null
  else
    vault_cli secrets enable -path="$MONTAJE" -description="Cuenta del oráculo (ADR 0021)" firmante-eth > /dev/null
  fi
  if [[ -n "${ORACULO_CHAIN_ID:-}" && -n "${ORACULO_EAS:-}" && -n "${ORACULO_LEASE_MANAGER:-}" ]]; then
    vault_cli write "$MONTAJE/config" chain_id="$ORACULO_CHAIN_ID" \
      destinos="$ORACULO_EAS,$ORACULO_LEASE_MANAGER" gas_maximo="${VAULT_GAS_MAXIMO:-5000000}" \
      gas_price_maximo="${VAULT_GAS_PRICE_MAXIMO:-}" > /dev/null
  else
    echo "Sin ORACULO_CHAIN_ID, ORACULO_EAS u ORACULO_LEASE_MANAGER: el plugin no firma hasta escribir $MONTAJE/config" >&2
  fi

  vault_cli policy write oraculo - < "$DIR/politicas/oraculo.hcl" > /dev/null
  vault_cli policy write admin-oraculo - < "$DIR/politicas/admin-oraculo.hcl" > /dev/null

  # AppRole: tokens de 1 h (máx. 4 h) solo con la política del oráculo; el secret_id no vence en desarrollo.
  if ! vault_cli auth list -format=json | jq -e 'has("approle/")' > /dev/null; then
    vault_cli auth enable approle > /dev/null
  fi
  vault_cli write auth/approle/role/oraculo token_policies=oraculo token_no_default_policy=true \
    token_ttl=1h token_max_ttl=4h token_type=service secret_id_ttl="${VAULT_SECRET_ID_TTL:-0}" \
    secret_id_num_uses=0 > /dev/null
  (
    umask 077
    vault_cli read -field=role_id auth/approle/role/oraculo/role-id > "$SECRETOS/oraculo.role_id"
    vault_cli write -f -field=secret_id auth/approle/role/oraculo/secret-id > "$SECRETOS/oraculo.secret_id"
  )
  echo "Configurado: $MONTAJE y AppRole oraculo; credenciales en $SECRETOS" >&2
}

clave() {
  if vault_cli read -format=json "$MONTAJE/claves/$CLAVE" > /dev/null 2>&1; then
    echo "La clave $CLAVE ya existe" >&2
  elif [[ -n "${ORACULO_CLAVE_PRIVADA_IMPORTAR:-}" ]]; then
    # Importar conserva la cuenta: solo el atestador original revoca en EAS (ADR 0015). Va por stdin, no en argv.
    printf '%s' "$ORACULO_CLAVE_PRIVADA_IMPORTAR" | vault_cli write "$MONTAJE/claves/$CLAVE" clave_privada=- > /dev/null
    echo "Clave $CLAVE importada" >&2
  else
    vault_cli write -f "$MONTAJE/claves/$CLAVE" > /dev/null
    echo "Clave $CLAVE creada: concede el rol ORACLE a su dirección en el AccessManager" >&2
  fi
  vault_cli read -field=direccion "$MONTAJE/claves/$CLAVE"
  echo
}

estado() {
  vault_cli status || true
  vault_cli read "$MONTAJE/config" 2>/dev/null || true
}

detener() {
  if [[ "${1:-}" == "--borrar" ]]; then
    "${COMPOSE[@]}" down -v
    rm -rf "$SECRETOS"
  else
    "${COMPOSE[@]}" down
  fi
}

comando="${1:-}"
shift || true
case "$comando" in
  iniciar | inicializar | configurar | clave | estado | detener) "$comando" "$@" ;;
  *) sed -n '2,14p' "$0" >&2; exit 1 ;;
esac
