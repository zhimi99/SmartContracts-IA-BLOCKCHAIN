#!/usr/bin/env bash
# Comprueba la configuración TLS del gateway con openssl: versiones y suites que acepta y que rechaza.
#
#   pruebas/seguridad/tls.sh [host:puerto]   (por omisión localhost:8443)
set -uo pipefail

destino="${1:-localhost:8443}"
fallos=0

intentar() { # $1 descripción, $2 esperado (acepta|rechaza), resto: opciones de openssl s_client
  local descripcion="$1" esperado="$2"
  shift 2
  if openssl s_client -connect "$destino" -servername localhost "$@" </dev/null >/dev/null 2>&1; then
    obtenido=acepta
  else
    obtenido=rechaza
  fi
  if [ "$obtenido" = "$esperado" ]; then
    echo "cumple     $descripcion: $obtenido"
  else
    echo "NO CUMPLE  $descripcion: esperado $esperado, obtenido $obtenido"
    fallos=$((fallos + 1))
  fi
}

intentar "TLS 1.3" acepta -tls1_3
intentar "TLS 1.2 con ECDHE y AES-GCM" acepta -tls1_2 -cipher ECDHE-RSA-AES128-GCM-SHA256
# Las versiones antiguas se piden con nivel de seguridad 0 para que el rechazo sea del servidor y no del cliente.
intentar "TLS 1.1" rechaza -tls1_1 -cipher 'DEFAULT:@SECLEVEL=0'
intentar "TLS 1.0" rechaza -tls1 -cipher 'DEFAULT:@SECLEVEL=0'
intentar "TLS 1.2 con CBC (AES128-SHA)" rechaza -tls1_2 -cipher 'AES128-SHA:@SECLEVEL=0'
intentar "TLS 1.2 sin secreto perfecto hacia adelante (AES256-GCM-SHA384)" rechaza -tls1_2 -cipher AES256-GCM-SHA384
intentar "TLS 1.2 con 3DES" rechaza -tls1_2 -cipher 'DES-CBC3-SHA:@SECLEVEL=0'

echo "TLS: $fallos controles no cumplen"
exit "$fallos"
