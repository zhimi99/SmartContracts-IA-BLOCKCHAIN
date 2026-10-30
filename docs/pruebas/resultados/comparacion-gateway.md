## Perfil comparacion (gateway)

- Destino: https://localhost:8443
- Tamaño del documento: 200 KiB
- Duración: 127 s
- Peticiones: 8295 (65.1 por segundo)
- Iteraciones: 1185
- VU máximos: 66
- Peticiones fallidas: 0.00 %
- Latencia global: mediana 16.1 ms, p95 53.1 ms, p99 82.7 ms, máx. 179.7 ms

| Operación | Peticiones | Mediana (ms) | p90 (ms) | p95 (ms) | p99 (ms) | Máx. (ms) | Fallidas |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| agregarParte | 1185 | 17.4 | 36.6 | 42.9 | 66.4 | 108.9 | 0.00 % |
| crearExpediente | 1185 | 15.6 | 31.9 | 37.1 | 56.9 | 131.2 | 0.00 % |
| obtenerExpediente | 2370 | 9.7 | 22.4 | 27.2 | 38.6 | 59.5 | 0.00 % |
| subirDocumento | 2370 | 29.5 | 60.2 | 72.1 | 119.2 | 179.7 | 0.00 % |
| verificarDocumento | 1185 | 4.1 | 11.1 | 14.3 | 20.6 | 30.1 | 0.00 % |

| Código HTTP | Respuestas |
| --- | ---: |
| 200 | 3555 |
| 201 | 2370 |
| 202 | 2370 |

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
