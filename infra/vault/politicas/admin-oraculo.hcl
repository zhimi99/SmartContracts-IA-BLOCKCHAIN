# Operador del oráculo (ADR 0021): fija los límites de firma y crea o importa claves. No puede firmar ni
# reemplazar o borrar una clave: rotar es crear otra con un nombre nuevo. Borrar queda para el token raíz.
path "oraculo-eth/config" {
  capabilities = ["read", "update"]
}

path "oraculo-eth/claves" {
  capabilities = ["list"]
}

path "oraculo-eth/claves/+" {
  capabilities = ["create", "read"]
}
