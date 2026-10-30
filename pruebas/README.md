# Pruebas de rendimiento y seguridad

Pruebas como código de la API del módulo a través del API Gateway ([ADR 0020](../docs/adr/0020-api-gateway-y-pruebas.md)). Cada prueba tiene umbrales que hacen fallar la ejecución. Los resultados medidos para la tesis están en [`docs/pruebas`](../docs/pruebas/README.md).

| Ruta | Prueba | Herramienta |
| --- | --- | --- |
| [`carga/flujo.js`](carga/flujo.js) | Perfiles de humo, carga, estrés, picos y comparación con y sin gateway | k6 |
| [`seguridad/gateway.js`](seguridad/gateway.js) | Transporte, cabeceras, superficie, CORS, tamaños, caracteres codificados, límites, JWT alterados, IDOR y roles | k6 |
| [`seguridad/tls.sh`](seguridad/tls.sh) | Versiones y suites TLS aceptadas y rechazadas | openssl |
| [`seguridad/zap.sh`](seguridad/zap.sh) | DAST guiado por `openapi.yaml` con un token de administrador. Recrea el gateway con límites de escáner autorizado durante el análisis y lo restaura al terminar | OWASP ZAP |
| [`.github/workflows/seguridad.yml`](../.github/workflows/seguridad.yml) | Vulnerabilidades en dependencias e imágenes, secretos en el historial y análisis estático de los contratos | OSV-Scanner, Gitleaks y Slither |
| [`lib`](lib) | Tokens, IP simulada del cliente, operaciones de la API y resumen en Markdown | k6 |

## Preparar la pila

```bash
pruebas/preparar-entorno.sh          # pruebas/.env.pruebas con secretos aleatorios de un solo uso (no se versiona)
mkdir -p pruebas/resultados && chmod 777 pruebas/resultados
export GATEWAY_PROFUNDIDAD_IP=1 GATEWAY_IPS_CONFIABLES=172.30.250.0/24
docker compose -f infra/gateway/docker-compose.yml up -d --build --wait
```

El generador de carga hace de balanceador: envía la IP de cada usuario virtual en `X-Forwarded-For`, del rango de pruebas 198.18.0.0/15 (RFC 2544). Así cada usuario tiene su propio cupo de peticiones, como ocurre en producción detrás de un balanceador.

El motor IDP queda fuera de la pila. Las validaciones se encolan como en producción y se reintentan en segundo plano sin afectar a las respuestas HTTP que se miden.

## Ejecutar

```bash
k6="docker compose -f infra/gateway/docker-compose.yml --profile pruebas run --rm"

$k6 k6 run /pruebas/carga/flujo.js                                         # humo (CI)
$k6 -e PERFIL=carga k6 run /pruebas/carga/flujo.js                         # 50 usuarios, 3 min
$k6 -e PERFIL=estres k6 run /pruebas/carga/flujo.js                        # de 50 a 400 usuarios
$k6 -e PERFIL=picos k6 run /pruebas/carga/flujo.js                         # de 10 a 300 usuarios en 10 s
$k6 -e PERFIL=comparacion -e PRUEBAS_OBJETIVO=directo k6 run /pruebas/carga/flujo.js
$k6 -e PERFIL=comparacion -e PRUEBAS_OBJETIVO=gateway k6 run /pruebas/carga/flujo.js
$k6 k6 run /pruebas/seguridad/gateway.js
pruebas/seguridad/tls.sh localhost:8443
pruebas/seguridad/zap.sh
```

Cada ejecución deja en `pruebas/resultados` un resumen en Markdown (latencia por operación, códigos HTTP y umbrales) y el JSON completo de k6. En GitHub, el workflow «Rendimiento» corre los perfiles largos bajo demanda y publica los mismos archivos como artefacto.

Opciones de `carga/flujo.js`:

| Variable | Por omisión | Uso |
| --- | --- | --- |
| `PERFIL` | `humo` | `humo`, `carga`, `estres`, `picos` o `comparacion` |
| `PRUEBAS_OBJETIVO` | `gateway` | `directo` mide la API sin el gateway |
| `PRUEBAS_TASA` | 10 | Iteraciones por segundo del perfil `comparacion` |
| `PRUEBAS_KIB_DOCUMENTO` | 200 | Tamaño del PDF sintético que suben las partes |
| `PRUEBAS_PAUSA_S` | 1 | Pausa media entre operaciones de un usuario |

## Objetivos de nivel de servicio

| Operación | p95 | Errores |
| --- | --- | --- |
| `obtenerExpediente`, `verificarDocumento` | < 300 ms | < 1 % |
| `crearExpediente`, `agregarParte` | < 500 ms | < 1 % |
| `subirDocumento` (200 KiB) | < 1 s | < 1 % |

En estrés y picos, los umbrales describen la degradación aceptable: p95 menor que 5 s y menos del 10 % de errores.
