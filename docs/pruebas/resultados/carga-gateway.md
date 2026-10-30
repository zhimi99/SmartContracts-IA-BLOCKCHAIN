## Perfil carga (gateway)

- Destino: https://localhost:8443
- Tamaño del documento: 200 KiB
- Duración: 274 s
- Peticiones: 13020 (47.5 por segundo)
- Iteraciones: 1860
- VU máximos: 50
- Peticiones fallidas: 0.00 %
- Latencia global: mediana 14.1 ms, p95 46.0 ms, p99 68.5 ms, máx. 171.6 ms

| Operación | Peticiones | Mediana (ms) | p90 (ms) | p95 (ms) | p99 (ms) | Máx. (ms) | Fallidas |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| agregarParte | 1860 | 14.9 | 30.2 | 37.3 | 52.7 | 122.3 | 0.00 % |
| crearExpediente | 1860 | 14.2 | 28.5 | 34.4 | 48.4 | 107.3 | 0.00 % |
| obtenerExpediente | 3720 | 8.0 | 19.4 | 23.8 | 33.3 | 70.9 | 0.00 % |
| subirDocumento | 3720 | 24.5 | 51.9 | 61.6 | 84.9 | 171.6 | 0.00 % |
| verificarDocumento | 1860 | 3.3 | 9.2 | 11.3 | 15.5 | 49.0 | 0.00 % |

| Código HTTP | Respuestas |
| --- | ---: |
| 200 | 5580 |
| 201 | 3720 |
| 202 | 3720 |

| Métrica | Umbral | Resultado |
| --- | --- | --- |
| `checks` | `rate>0.99` | cumple |
| `http_req_duration{operacion:agregarParte}` | `p(95)<500` | cumple |
| `http_req_duration{operacion:crearExpediente}` | `p(95)<500` | cumple |
| `http_req_duration{operacion:obtenerExpediente}` | `p(95)<300` | cumple |
| `http_req_duration{operacion:subirDocumento}` | `p(95)<1000` | cumple |
| `http_req_duration{operacion:verificarDocumento}` | `p(95)<300` | cumple |
| `http_req_failed` | `rate<0.01` | cumple |
| `http_req_failed{operacion:agregarParte}` | `rate<0.01` | cumple |
| `http_req_failed{operacion:crearExpediente}` | `rate<0.01` | cumple |
| `http_req_failed{operacion:obtenerExpediente}` | `rate<0.01` | cumple |
| `http_req_failed{operacion:subirDocumento}` | `rate<0.01` | cumple |
| `http_req_failed{operacion:verificarDocumento}` | `rate<0.01` | cumple |
| `http_reqs{operacion:agregarParte}` | `count>0` | cumple |
| `http_reqs{operacion:crearExpediente}` | `count>0` | cumple |
| `http_reqs{operacion:obtenerExpediente}` | `count>0` | cumple |
| `http_reqs{operacion:subirDocumento}` | `count>0` | cumple |
| `http_reqs{operacion:verificarDocumento}` | `count>0` | cumple |
