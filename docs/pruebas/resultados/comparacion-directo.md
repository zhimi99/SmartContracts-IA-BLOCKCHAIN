## Perfil comparacion (directo)

- Destino: http://localhost:3000
- Tamaño del documento: 200 KiB
- Duración: 127 s
- Peticiones: 8274 (65.1 por segundo)
- Iteraciones: 1182
- VU máximos: 69
- Peticiones fallidas: 0.00 %
- Latencia global: mediana 14.4 ms, p95 52.0 ms, p99 79.9 ms, máx. 318.2 ms

| Operación | Peticiones | Mediana (ms) | p90 (ms) | p95 (ms) | p99 (ms) | Máx. (ms) | Fallidas |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| agregarParte | 1182 | 15.8 | 36.2 | 46.6 | 65.0 | 137.1 | 0.00 % |
| crearExpediente | 1182 | 13.8 | 31.3 | 40.0 | 58.8 | 186.8 | 0.00 % |
| obtenerExpediente | 2364 | 7.7 | 22.1 | 27.2 | 42.5 | 112.9 | 0.00 % |
| subirDocumento | 2364 | 26.4 | 59.4 | 72.3 | 113.8 | 318.2 | 0.00 % |
| verificarDocumento | 1182 | 2.7 | 9.6 | 12.3 | 19.8 | 41.8 | 0.00 % |

| Código HTTP | Respuestas |
| --- | ---: |
| 200 | 3546 |
| 201 | 2364 |
| 202 | 2364 |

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
