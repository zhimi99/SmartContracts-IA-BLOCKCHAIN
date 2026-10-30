#!/usr/bin/env bash
# Genera pruebas/.env.pruebas para la pila de infra/gateway con secretos aleatorios de un solo uso.
# El archivo no se versiona (.gitignore): ningún secreto de las pruebas queda en el repositorio.
#
#   pruebas/preparar-entorno.sh [archivo]
set -euo pipefail

destino="${1:-$(dirname "$0")/.env.pruebas}"
hex() { openssl rand -hex "$1"; }

cliente_secreto="$(hex 32)"
cliente_sha256="$(printf '%s' "$cliente_secreto" | sha256sum | cut -d' ' -f1)"

umask 077
cat > "$destino" <<VARIABLES
# Generado por pruebas/preparar-entorno.sh el $(date -u +%Y-%m-%dT%H:%M:%SZ). No subir al repositorio.

# API del módulo (apps/api). Supabase Auth con secreto HS256: las pruebas firman los JWT de los usuarios.
SUPABASE_JWT_SECRET=$(hex 32)
SUPABASE_JWT_ISSUER=https://pruebas.supabase.local/auth/v1
SUPABASE_JWT_AUDIENCE=authenticated
CHAIN_ID=1337
API_PUERTO=3000
API_CLAVE_MAESTRA=$(hex 32)
API_SEMILLA_CUSTODIA=$(hex 32)
API_EMISOR_TOKENS=gobernanza-api
API_SECRETO_TOKENS=$(hex 32)
API_CUENTAS_SERVICIO='[{"clienteId":"plataforma-pruebas","secretoSha256":"${cliente_sha256}","scopes":["expedientes:write","webhooks:write"]}]'
API_VIGILANCIA_MORA_S=0
API_NIVEL_REGISTRO=warn
# El motor IDP queda fuera de la pila: las validaciones se reintentan en segundo plano sin afectar al HTTP.
IDP_URL=http://idp-fuera-de-la-pila:8000
IDP_TOKEN_SERVICIO=$(hex 32)

# Pruebas (k6)
PRUEBAS_CLIENTE_ID=plataforma-pruebas
PRUEBAS_CLIENTE_SECRETO=${cliente_secreto}
VARIABLES

echo "Variables de prueba en $destino"
