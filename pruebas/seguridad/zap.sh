#!/usr/bin/env bash
# DAST con OWASP ZAP (API scan): importa openapi.yaml, recorre cada operación por el gateway con un token de
# administrador y ejecuta el análisis activo. Las reglas de zap-reglas.tsv hacen fallar el análisis con las
# vulnerabilidades graves (inyección, XSS, recorrido de rutas, SSRF, XXE, ejecución remota).
#
# Durante el análisis, el gateway se recrea con límites de peticiones muy altos, como se hace al dar de alta un
# escáner autorizado: con los límites normales, ZAP recibe 429 intercalados y los toma por respuestas distintas a
# sus cargas (falsos positivos de inyección SQL booleana). Los límites se prueban aparte en seguridad/gateway.js.
# Al terminar, el gateway vuelve a los límites del entorno. ZAP_LIMITES_NORMALES=1 analiza con los límites normales.
#
#   pruebas/seguridad/zap.sh      (con la pila de infra/gateway levantada y pruebas/.env.pruebas)
set -euo pipefail

raiz="$(cd "$(dirname "$0")/../.." && pwd)"
red="${ZAP_RED:-gobernanza-pila_pila}"
objetivo="${ZAP_OBJETIVO:-https://gateway:8443}"
imagen="${ZAP_IMAGEN:-ghcr.io/zaproxy/zaproxy:stable}"
resultados="$raiz/pruebas/resultados"
compose=(docker compose -f "$raiz/infra/gateway/docker-compose.yml")

set -a
# shellcheck disable=SC1091
. "$raiz/pruebas/.env.pruebas"
set +a
token="$(node "$raiz/pruebas/seguridad/token.mjs" ADMIN)"

# ZAP corre con su propio usuario: el directorio de trabajo debe admitir su escritura.
mkdir -p "$resultados"
chmod 777 "$resultados"
cp "$raiz/pruebas/seguridad/zap-reglas.tsv" "$resultados/zap-reglas.tsv"

# El token viaja en todas las peticiones y todas se identifican como un mismo cliente ante el gateway. Van en un
# archivo de opciones porque ZAP separa por espacios las opciones de -z. Se borra al terminar.
cat > "$resultados/zap-opciones.prop" <<OPCIONES
replacer.full_list(0).description=token
replacer.full_list(0).enabled=true
replacer.full_list(0).matchtype=REQ_HEADER
replacer.full_list(0).matchstr=Authorization
replacer.full_list(0).regex=false
replacer.full_list(0).replacement=Bearer ${token}
replacer.full_list(1).description=cliente
replacer.full_list(1).enabled=true
replacer.full_list(1).matchtype=REQ_HEADER
replacer.full_list(1).matchstr=X-Forwarded-For
replacer.full_list(1).regex=false
replacer.full_list(1).replacement=198.18.255.254
scanner.threadPerHost=3
OPCIONES

gateway() {
  "${compose[@]}" up -d --no-deps --wait gateway >/dev/null
}

restaurar() {
  rm -f "$resultados/zap-opciones.prop"
  if [ -z "${ZAP_LIMITES_NORMALES:-}" ]; then
    echo "Gateway con los límites del entorno"
    gateway
  fi
}
trap restaurar EXIT

if [ -z "${ZAP_LIMITES_NORMALES:-}" ]; then
  echo "Gateway con límites de análisis para ZAP"
  GATEWAY_LIMITE_PROMEDIO=100000 GATEWAY_LIMITE_RAFAGA=100000 GATEWAY_LIMITE_PUBLICO=100000 \
    GATEWAY_LIMITE_DOCUMENTOS=100000 GATEWAY_LIMITE_OAUTH_POR_MINUTO=100000 GATEWAY_CONCURRENCIA_POR_IP=1000 \
    gateway
fi

estado=0
docker run --rm --network "$red" \
  -v "$resultados:/zap/wrk:rw" \
  -v "$raiz/packages/api-contract/openapi.yaml:/zap/openapi.yaml:ro" \
  "$imagen" zap-api-scan.py \
  -t /zap/openapi.yaml -f openapi -O "$objetivo" \
  -c zap-reglas.tsv -I \
  -r zap.html -J zap.json -w zap.md \
  -z "-configfile /zap/wrk/zap-opciones.prop" || estado=$?

# 0: sin fallos; 1: alguna regla FAIL; 2: solo advertencias (no fallan con -I); 3: error de ZAP.
echo "OWASP ZAP terminó con el código $estado"
exit "$estado"
