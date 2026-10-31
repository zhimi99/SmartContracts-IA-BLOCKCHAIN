# Imagen de producción del motor IDP. Sin extras por defecto; con `--build-arg EXTRAS="tesseract modelos"`
# lleva Tesseract y ONNX Runtime para la política v3 (ver README).
FROM python:3.12-slim AS base
COPY --from=ghcr.io/astral-sh/uv:0.11.32 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /app
ARG EXTRAS=""
RUN if echo " $EXTRAS " | grep -q " tesseract "; then \
      apt-get update && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-spa \
      && rm -rf /var/lib/apt/lists/*; \
    fi

COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project $(for e in $EXTRAS; do printf -- '--extra %s ' "$e"; done)
COPY README.md ./
COPY src ./src
RUN uv sync --frozen --no-dev $(for e in $EXTRAS; do printf -- '--extra %s ' "$e"; done)

RUN useradd --system --uid 10001 idp
USER idp
ENV PATH="/app/.venv/bin:$PATH"
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=3s CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/salud')"
CMD ["uvicorn", "idp.api.main:crear_app_desde_entorno", "--factory", "--host", "0.0.0.0", "--port", "8000"]
