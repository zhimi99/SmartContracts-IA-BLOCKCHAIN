#!/usr/bin/env bash
# Pila local de punta a punta: Supabase local (Auth y Storage), API, motor IDP, oráculo, PostgreSQL y Redis,
# sobre la red Besu de infra/besu. Uso: infra/local/local.sh <comando>
#
#   preparar [--forzar] [--sin-supabase]
#                         levanta Supabase local, crea los usuarios de prueba y genera infra/local/.env.local
#                         (secretos, claves de la red y direcciones de los contratos). --sin-supabase: tokens
#                         firmados por cliente.mjs y documentos en disco, para equipos con poca memoria
#   iniciar [--ollama]    construye las imágenes y levanta la pila (con --ollama, también Ollama en Docker)
#   estado                contenedores y salud de cada servicio
#   registros [servicio]  registros en vivo (api, idp, oraculo, migraciones…)
#   demo --corpus <dir>   flujo completo con el corpus sintético (cliente.mjs demo)
#   detener [--borrar]    baja la pila y Supabase; --borrar elimina también las bases de datos y los documentos
#
# Antes: pnpm install y la red Besu con sus contratos (ver infra/local/README.md).
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RAIZ="$(cd "$DIR/../.." && pwd)"
ENV_LOCAL="$DIR/.env.local"
RED_ENV="$RAIZ/infra/besu/red/red.env"
# Supabase CLI fijada: crea sus contenedores (supabase_*_gobernanza-local) y su red en Docker.
SUPABASE=(npx --yes supabase@2.122.0 --workdir "$DIR")
SUPABASE_RED=supabase_network_gobernanza-local
SUPABASE_INTERNO=http://supabase_kong_gobernanza-local:8000
BUCKET=gobernanza-documentos
ROLES=(ADMIN ARRENDADOR ARRENDATARIO AUDITOR)

falla() { echo "✘ $*" >&2; exit 1; }
requiere() { command -v "$1" > /dev/null || falla "Falta '$1' en el PATH: $2"; }
hex() { openssl rand -hex "$1"; }
uuid() { cat /proc/sys/kernel/random/uuid; }
valor() { grep -m1 "^$1=" "$ENV_LOCAL" | cut -d= -f2- | sed -e "s/^['\"]//" -e "s/['\"]$//"; }
con_supabase() { [[ -f "$ENV_LOCAL" ]] && grep -q '^LOCAL_SUPABASE=1' "$ENV_LOCAL"; }

# Con Supabase, la API se une a la red de Supabase local para usar su Storage.
compose() {
  local archivos=(-f "$DIR/docker-compose.yml")
  con_supabase && archivos+=(-f "$DIR/docker-compose.supabase.yml")
  docker compose "${archivos[@]}" "$@"
}

# --- Supabase local --------------------------------------------------------------------------------------

supabase_iniciar() {
  requiere npx "instala Node 22 (nvm install 22)"
  echo "Levantando Supabase local (la primera vez descarga sus imágenes)…"
  "${SUPABASE[@]}" start > /dev/null
  mkdir -p "$DIR/supabase/.temp"
  "${SUPABASE[@]}" status -o env > "$DIR/supabase/.temp/estado.env"
}

supabase_dato() { grep -m1 "^$1=" "$DIR/supabase/.temp/estado.env" | cut -d= -f2- | tr -d '"'; }

# Crea (o actualiza) un usuario confirmado con su rol de gobernanza y devuelve su id.
supabase_usuario() { # <url> <service_role> <correo> <clave> <rol>
  local url=$1 servicio=$2 correo=$3 clave=$4 rol=$5 cuerpo respuesta id
  cuerpo=$(jq -nc --arg e "$correo" --arg p "$clave" --arg r "$rol" \
    '{email: $e, password: $p, email_confirm: true, app_metadata: {gobernanza_role: $r}}')
  respuesta=$(curl -s -X POST "$url/auth/v1/admin/users" -H "apikey: $servicio" \
    -H "Authorization: Bearer $servicio" -H 'Content-Type: application/json' -d "$cuerpo")
  id=$(jq -r '.id // empty' <<< "$respuesta")
  if [[ -z "$id" ]]; then
    # Ya existía (preparar --forzar): se busca y se le pone la clave y el rol nuevos.
    id=$(curl -sf "$url/auth/v1/admin/users?per_page=1000" -H "apikey: $servicio" \
      -H "Authorization: Bearer $servicio" | jq -r --arg e "$correo" '.users[] | select(.email == $e) | .id')
    [[ -n "$id" ]] || falla "No se pudo crear $correo en Supabase: $respuesta"
    curl -sf -X PUT "$url/auth/v1/admin/users/$id" -H "apikey: $servicio" -H "Authorization: Bearer $servicio" \
      -H 'Content-Type: application/json' -d "$cuerpo" > /dev/null
  fi
  echo "$id"
}

# --- Comandos --------------------------------------------------------------------------------------------

preparar() {
  local forzar=false supabase=true
  for arg in "$@"; do
    case "$arg" in
      --forzar) forzar=true ;;
      --sin-supabase) supabase=false ;;
      *) falla "Opción desconocida: $arg" ;;
    esac
  done
  requiere docker "instala Docker Desktop (con la integración de WSL2) o Docker Engine"
  requiere jq "sudo apt install jq"
  requiere cast "instala Foundry: https://getfoundry.sh"
  requiere openssl "sudo apt install openssl"
  requiere curl "sudo apt install curl"
  if [[ -f "$ENV_LOCAL" && "$forzar" != true ]]; then
    falla "$ENV_LOCAL ya existe. Usa 'preparar --forzar' (cambia las cuentas: ejecuta antes 'detener --borrar')"
  fi
  [[ -f "$RED_ENV" ]] || falla "Falta $RED_ENV: ejecuta 'pnpm red:generar && pnpm red:iniciar'"
  set -a; source "$RED_ENV"; set +a
  local despliegue="$RAIZ/packages/contracts/deployments/${CHAIN_ID}.json"
  [[ -f "$despliegue" ]] || falla "Falta $despliegue: ejecuta 'pnpm red:desplegar'"

  local eas esquema lease
  eas=$(jq -er .eas "$despliegue")
  esquema=$(jq -er .documentSchema "$despliegue")
  lease=$(jq -er .leaseManager "$despliegue")

  # Firmante EIP-712 del motor IDP: el oráculo solo acepta resultados firmados por esta dirección.
  local idp_clave idp_direccion
  idp_clave="0x$(hex 32)"
  idp_direccion=$(cast wallet address --private-key "$idp_clave")

  local cliente_secreto cliente_sha256
  cliente_secreto="$(hex 32)"
  cliente_sha256="$(printf '%s' "$cliente_secreto" | sha256sum | cut -d' ' -f1)"

  local extractor="local"
  [[ -n "${ANTHROPIC_API_KEY:-}" ]] && extractor="claude"

  # Usuarios de prueba: en Supabase local o, sin él, ids aleatorios con tokens firmados por cliente.mjs.
  local -A ids
  local bloque_auth clave_usuarios
  clave_usuarios="Bemani-$(hex 12)"
  if [[ "$supabase" == true ]]; then
    supabase_iniciar
    local url servicio anon jwt_secreto token cabecera carga alg iss
    url=$(supabase_dato API_URL)
    servicio=$(supabase_dato SERVICE_ROLE_KEY)
    anon=$(supabase_dato ANON_KEY)
    jwt_secreto=$(supabase_dato JWT_SECRET)
    [[ -n "$url" && -n "$servicio" && -n "$anon" ]] || falla "No se pudieron leer las claves de 'supabase status'"
    for rol in "${ROLES[@]}"; do
      ids[$rol]=$(supabase_usuario "$url" "$servicio" "${rol,,}@bemani.local" "$clave_usuarios" "$rol")
    done
    # El emisor y el algoritmo se leen de un token real, no se suponen.
    token=$(curl -sf -X POST "$url/auth/v1/token?grant_type=password" -H "apikey: $anon" \
      -H 'Content-Type: application/json' \
      -d "$(jq -nc --arg p "$clave_usuarios" '{email: "admin@bemani.local", password: $p}')" | jq -r .access_token)
    [[ "$token" == *.*.* ]] || falla "Supabase Auth no entregó un token al administrador de prueba"
    decodificar() { local s=${1//-/+}; s=${s//_//}; while (( ${#s} % 4 )); do s+="="; done; base64 -d <<< "$s"; }
    cabecera=$(decodificar "$(cut -d. -f1 <<< "$token")")
    carga=$(decodificar "$(cut -d. -f2 <<< "$token")")
    alg=$(jq -r .alg <<< "$cabecera")
    iss=$(jq -r .iss <<< "$carga")
    [[ "$(jq -r .app_metadata.gobernanza_role <<< "$carga")" == ADMIN ]] \
      || falla "El token de Supabase no trae app_metadata.gobernanza_role"
    local verificacion="SUPABASE_JWKS_URL=$SUPABASE_INTERNO/auth/v1/.well-known/jwks.json"
    [[ "$alg" == HS256 ]] && verificacion="SUPABASE_JWT_SECRET=$jwt_secreto"
    bloque_auth="# Supabase local (infra/local/supabase): Auth en $url, Studio en http://127.0.0.1:54323
LOCAL_SUPABASE=1
LOCAL_SUPABASE_URL=$url
LOCAL_SUPABASE_ANON_KEY=$anon
# Los usuarios de prueba son <rol>@bemani.local con esta clave (por ejemplo admin@bemani.local)
LOCAL_CLAVE_USUARIOS=$clave_usuarios
# Tokens de Supabase firmados con $alg
$verificacion
SUPABASE_JWT_ISSUER=$iss
SUPABASE_JWT_AUDIENCE=authenticated
# Documentos cifrados en el bucket privado de Supabase Storage (red interna de Docker)
API_ALMACEN=supabase
SUPABASE_URL=$SUPABASE_INTERNO
SUPABASE_SERVICE_ROLE_KEY=$servicio
STORAGE_BUCKET=$BUCKET"
  else
    for rol in "${ROLES[@]}"; do ids[$rol]=$(uuid); done
    bloque_auth="# Sin Supabase: cliente.mjs firma los tokens con este secreto HS256; documentos en un volumen local
LOCAL_SUPABASE=0
SUPABASE_JWT_SECRET=$(hex 32)
SUPABASE_JWT_ISSUER=https://local.supabase.invalid/auth/v1
SUPABASE_JWT_AUDIENCE=authenticated
API_ALMACEN=disco"
  fi

  umask 077
  cat > "$ENV_LOCAL" <<VARIABLES
# Generado por infra/local/local.sh preparar el $(date -u +%Y-%m-%dT%H:%M:%SZ). No subir al repositorio.
# Secretos de un solo uso para la pila local: nunca los reutilices en otro entorno.

# --- Usuarios de prueba (ids de Supabase) ---
LOCAL_ADMIN_ID=${ids[ADMIN]}
LOCAL_ARRENDADOR_ID=${ids[ARRENDADOR]}
LOCAL_ARRENDATARIO_ID=${ids[ARRENDATARIO]}
LOCAL_AUDITOR_ID=${ids[AUDITOR]}
# Cuenta de servicio de la plataforma (POST /v1/oauth/token)
LOCAL_CLIENTE_ID=plataforma-local
LOCAL_CLIENTE_SECRETO=${cliente_secreto}

${bloque_auth}

# --- API del módulo (apps/api) ---
CHAIN_ID=${CHAIN_ID}
API_PUERTO=3000
API_ALMACEN_DIRECTORIO=/datos/almacen
API_CLAVE_MAESTRA=$(hex 32)
API_SEMILLA_CUSTODIA=$(hex 32)
API_EMISOR_TOKENS=gobernanza-api
API_SECRETO_TOKENS=$(hex 32)
API_CUENTAS_SERVICIO='[{"clienteId":"plataforma-local","secretoSha256":"${cliente_sha256}","scopes":["expedientes:write","webhooks:write"]}]'
API_EXIGIR_MFA_ADMIN=false
API_WEBHOOKS_HTTP=true
API_NIVEL_REGISTRO=info
API_LEASE_MANAGER=${lease}
# Con 'pnpm red:iniciar --explorador' (Blockscout), los contratos traen el enlace de cada transacción
API_EXPLORADOR_URL=http://localhost:3001
# Módulo de pagos (ADR 0030): apagado, la cadena es solo el registro de documentos y contratos aprobados.
# Para encenderlo: true aquí y en ORACULO_PAGOS_HABILITADOS, y 'PAGOS_HABILITADOS=true pnpm red:desplegar'
API_PAGOS_HABILITADOS=false
API_VIGILANCIA_MORA_S=600
IDP_TOKEN_SERVICIO=$(hex 32)

# --- Motor IDP (services/idp) ---
# claude (requiere ANTHROPIC_API_KEY) | local (Ollama) | respaldo | consenso
IDP_EXTRACTOR=${extractor}
ANTHROPIC_API_KEY=${ANTHROPIC_API_KEY:-}
IDP_CLAUDE_MODELO=claude-opus-5-5
IDP_CLAUDE_ESFUERZO=medium
# Ollama instalado en Windows o en el host: host.docker.internal. Con 'iniciar --ollama': http://ollama:11434
IDP_LOCAL_URL=http://host.docker.internal:11434
IDP_LOCAL_MODELO=qwen2.5vl:7b
IDP_LOCAL_TIMEOUT_S=300
# Política v2: OCR Tesseract + forense. Para la v3, copia los modelos ONNX a infra/local/modelos y pon /modelos
IDP_OCR=tesseract
IDP_FORENSE=true
IDP_MODELOS_TEXTO=
IDP_FIRMANTE_CLAVE_PRIVADA=${idp_clave}
IDP_CHAIN_ID=${CHAIN_ID}

# --- Oráculo (apps/oracle) ---
ORACULO_CHAIN_ID=${CHAIN_ID}
ORACULO_EAS=${eas}
ORACULO_ESQUEMA_DOCUMENTO=${esquema}
ORACULO_LEASE_MANAGER=${lease}
ORACULO_FIRMANTE=local
ORACULO_CLAVE_PRIVADA=${ORACULO_KEY}
ORACULO_DIRECCION=${ORACULO_ADDRESS}
ORACULO_FIRMANTES_IDP=${idp_direccion}
ORACULO_PAGOS_HABILITADOS=false
ORACULO_PUERTO=8081
VARIABLES

  # Consola web (apps/web): el ingreso con los usuarios de prueba usa la clave pública (anon) de Supabase local.
  if [[ "$supabase" == true ]]; then
    cat > "$RAIZ/apps/web/.env.local" <<VARIABLES
# Generado por infra/local/local.sh preparar. No subir al repositorio.
VITE_MODO=local
VITE_SUPABASE_URL=$url
VITE_SUPABASE_ANON_KEY=$anon
VARIABLES
  fi

  # La cuenta custodiada del administrador se deriva con el mismo código de la API (ADR 0018).
  echo "Construyendo la imagen de la API para derivar la cuenta del administrador…"
  compose build api > /dev/null
  local admin_direccion
  admin_direccion=$(compose run --rm --no-deps -T --entrypoint node api \
    dist/scripts/direccion-custodiada.js "${ids[ADMIN]}" | tr -d '\r' | tail -1)
  [[ "$admin_direccion" =~ ^0x[0-9a-fA-F]{40}$ ]] || falla "No se pudo derivar la cuenta del administrador"
  printf '\n# Cuenta custodiada de LOCAL_ADMIN_ID: firma revisiones, revocaciones y decisiones del arriendo\nORACULO_ADMINISTRADORES=%s\n' \
    "$admin_direccion" >> "$ENV_LOCAL"

  echo "✔ $ENV_LOCAL listo"
  echo "  usuarios:          ${ROLES[*],,} ($([[ "$supabase" == true ]] && echo "Supabase local, <rol>@bemani.local" || echo "tokens locales"))"
  echo "  extractor del IDP: $extractor (cámbialo en IDP_EXTRACTOR; con claude agrega ANTHROPIC_API_KEY)"
  echo "  firmante del IDP:  $idp_direccion"
  echo "  administrador:     $admin_direccion"
  [[ "$supabase" == true ]] && echo "  consola web:       apps/web/.env.local (pnpm --filter @gobernanza/web dev)"
  return 0
}

iniciar() {
  [[ -f "$ENV_LOCAL" ]] || falla "Falta $ENV_LOCAL: ejecuta '$0 preparar'"
  docker network inspect gobernanza-besu_besu > /dev/null 2>&1 \
    || falla "La red Besu no está levantada: ejecuta 'pnpm red:iniciar' (infra/besu)"
  if con_supabase; then
    docker network inspect "$SUPABASE_RED" > /dev/null 2>&1 || supabase_iniciar
  fi
  if [[ "$(valor IDP_EXTRACTOR)" =~ ^(claude|respaldo|consenso)$ && -z "$(valor ANTHROPIC_API_KEY)" ]]; then
    falla "IDP_EXTRACTOR=$(valor IDP_EXTRACTOR) necesita ANTHROPIC_API_KEY en $ENV_LOCAL"
  fi
  local perfiles=()
  [[ "${1:-}" == "--ollama" ]] && perfiles=(--profile ollama)
  compose "${perfiles[@]}" up -d --build --wait
  if [[ "${1:-}" == "--ollama" ]]; then
    echo "Descargando el modelo de visión en Ollama (unos 6 GB la primera vez)…"
    compose exec -T ollama ollama pull "$(valor IDP_LOCAL_MODELO)"
  fi
  calentar_modelo
  estado
}

# Con el extractor local, la primera petición carga el modelo en la GPU y puede agotar IDP_LOCAL_TIMEOUT_S con
# varios documentos en cola. Se carga antes, desde el contenedor del IDP (la misma ruta de red que usa el motor).
calentar_modelo() {
  [[ "$(valor IDP_EXTRACTOR)" =~ ^(local|respaldo|consenso)$ ]] || return 0
  echo "Cargando $(valor IDP_LOCAL_MODELO) en Ollama ($(valor IDP_LOCAL_URL))…"
  if compose exec -T idp python - <<'PY'
import json, os, urllib.request
url = os.environ["IDP_LOCAL_URL"].rstrip("/") + "/api/generate"
cuerpo = json.dumps({"model": os.environ["IDP_LOCAL_MODELO"], "keep_alive": "30m"}).encode()
urllib.request.urlopen(urllib.request.Request(url, cuerpo, {"Content-Type": "application/json"}), timeout=900).read()
PY
  then
    echo "  modelo cargado"
  else
    echo "  aviso: no se pudo cargar el modelo. ¿Ollama está abierto y tiene el modelo? (ollama list)" >&2
  fi
}

estado() {
  compose ps
  node "$DIR/cliente.mjs" salud || true
}

registros() { compose logs -f --tail 100 "$@"; }

demo() {
  calentar_modelo
  node "$DIR/cliente.mjs" demo "$@"
}

detener() {
  local volumenes=()
  [[ "${1:-}" == "--borrar" ]] && volumenes=(-v)
  compose --profile ollama down "${volumenes[@]}" --remove-orphans
  if con_supabase; then
    if [[ "${1:-}" == "--borrar" ]]; then "${SUPABASE[@]}" stop --no-backup; else "${SUPABASE[@]}" stop; fi
  fi
}

comando="${1:-}"; shift || true
case "$comando" in
  preparar|iniciar|estado|registros|demo|detener) "$comando" "$@" ;;
  *) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
