# Vault del oráculo en desarrollo (ADR 0021). Producción: TLS, almacenamiento integrado (Raft) con varios nodos y
# auto-unseal con un KMS o HSM; ver docs/seguridad/firma-del-oraculo.md.
ui            = false
log_level     = "info"
api_addr      = "http://127.0.0.1:8200"
plugin_directory = "/vault/plugins"

# Sin mlock: el contenedor no recibe IPC_LOCK. En un host de producción se desactiva el swap o se concede IPC_LOCK.
disable_mlock = true

storage "file" {
  path = "/vault/file"
}

# Solo se publica en 127.0.0.1 (docker-compose.yml). Sin TLS únicamente en desarrollo.
listener "tcp" {
  address     = "0.0.0.0:8200"
  tls_disable = true
}
