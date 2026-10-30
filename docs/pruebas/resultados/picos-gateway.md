## Perfil picos (gateway)

- Destino: https://localhost:8443
- Tamaño del documento: 200 KiB
- Duración: 207 s
- Peticiones: 17906 (86.5 por segundo)
- Iteraciones: 2558
- VU máximos: 300
- Peticiones fallidas: 0.00 %
- Latencia global: mediana 305.5 ms, p95 1029.3 ms, p99 1219.7 ms, máx. 1386.6 ms

| Operación | Peticiones | Mediana (ms) | p90 (ms) | p95 (ms) | p99 (ms) | Máx. (ms) | Fallidas |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| agregarParte | 2558 | 625.2 | 810.0 | 855.7 | 1014.6 | 1089.2 | 0.00 % |
| crearExpediente | 2558 | 606.9 | 806.1 | 847.4 | 1008.0 | 1059.4 | 0.00 % |
| obtenerExpediente | 5116 | 196.3 | 273.6 | 294.2 | 346.2 | 439.5 | 0.00 % |
| subirDocumento | 5116 | 854.6 | 1075.3 | 1139.1 | 1319.1 | 1386.6 | 0.00 % |
| verificarDocumento | 2558 | 185.5 | 263.8 | 284.7 | 331.3 | 421.8 | 0.00 % |

| Código HTTP | Respuestas |
| --- | ---: |
| 200 | 7674 |
| 201 | 5116 |
| 202 | 5116 |

| Métrica | Umbral | Resultado |
| --- | --- | --- |
| `checks` | `rate>0.90` | cumple |
| `http_req_duration{operacion:agregarParte}` | `p(95)<5000` | cumple |
| `http_req_duration{operacion:crearExpediente}` | `p(95)<5000` | cumple |
| `http_req_duration{operacion:obtenerExpediente}` | `p(95)<5000` | cumple |
| `http_req_duration{operacion:subirDocumento}` | `p(95)<5000` | cumple |
| `http_req_duration{operacion:verificarDocumento}` | `p(95)<5000` | cumple |
| `http_req_failed` | `rate<0.10` | cumple |
| `http_req_failed{operacion:agregarParte}` | `rate<0.10` | cumple |
| `http_req_failed{operacion:crearExpediente}` | `rate<0.10` | cumple |
| `http_req_failed{operacion:obtenerExpediente}` | `rate<0.10` | cumple |
| `http_req_failed{operacion:subirDocumento}` | `rate<0.10` | cumple |
| `http_req_failed{operacion:verificarDocumento}` | `rate<0.10` | cumple |
| `http_reqs{operacion:agregarParte}` | `count>0` | cumple |
| `http_reqs{operacion:crearExpediente}` | `count>0` | cumple |
| `http_reqs{operacion:obtenerExpediente}` | `count>0` | cumple |
| `http_reqs{operacion:subirDocumento}` | `count>0` | cumple |
| `http_reqs{operacion:verificarDocumento}` | `count>0` | cumple |
