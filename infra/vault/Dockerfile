# Vault con el plugin firmante-eth (ADR 0021). Contexto: raíz del monorepo.
#   docker build -f infra/vault/Dockerfile -t gobernanza-vault .
FROM golang:1.26-alpine AS plugin
WORKDIR /src
COPY services/firmante-vault/go.mod services/firmante-vault/go.sum ./
RUN go mod download
COPY services/firmante-vault/ ./
# Binario estático y reproducible; su SHA-256 es el que Vault exige al registrar el plugin.
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /salida/firmante-eth ./cmd/firmante-eth \
 && sha256sum /salida/firmante-eth | cut -d' ' -f1 > /salida/firmante-eth.sha256

FROM hashicorp/vault:2.2.1
# El directorio de plugins es de root y solo legible por Vault: nadie puede cambiar el binario registrado.
COPY --from=plugin --chown=root:root --chmod=0755 /salida/firmante-eth /vault/plugins/firmante-eth
COPY --from=plugin --chown=root:root --chmod=0644 /salida/firmante-eth.sha256 /vault/plugins/firmante-eth.sha256
COPY --chown=root:root --chmod=0644 infra/vault/vault.hcl /vault/config/vault.hcl
EXPOSE 8200
HEALTHCHECK --interval=5s --timeout=3s --retries=20 \
  CMD wget -q -O /dev/null "http://127.0.0.1:8200/v1/sys/health?uninitcode=200&sealedcode=200" || exit 1
CMD ["server"]
