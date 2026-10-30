# Oráculo (ADR 0021): lee la dirección de su clave y firma con ella. No puede crear, importar, borrar ni listar
# claves, ni cambiar los límites de firma. El rol de AppRole emite sus tokens sin la política «default».
path "oraculo-eth/claves/oraculo" {
  capabilities = ["read"]
}

path "oraculo-eth/claves/oraculo/firmar" {
  capabilities = ["update"]
}
