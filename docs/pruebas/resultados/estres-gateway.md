## Perfil estres (gateway)

- Destino: https://localhost:8443
- Tamaño del documento: 200 KiB
- Duración: 425 s
- Peticiones: 63812 (150.1 por segundo)
- Iteraciones: 9116
- VU máximos: 400
- Peticiones fallidas: 0.00 %
- Latencia global: mediana 348.8 ms, p95 1564.9 ms, p99 1817.5 ms, máx. 2196.0 ms

| Operación | Peticiones | Mediana (ms) | p90 (ms) | p95 (ms) | p99 (ms) | Máx. (ms) | Fallidas |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| agregarParte | 9116 | 683.9 | 1251.7 | 1340.7 | 1458.9 | 1705.2 | 0.00 % |
| crearExpediente | 9116 | 686.7 | 1247.6 | 1340.7 | 1453.4 | 1707.9 | 0.00 % |
| obtenerExpediente | 18232 | 219.2 | 419.7 | 456.9 | 527.6 | 632.7 | 0.00 % |
| subirDocumento | 18232 | 913.9 | 1671.7 | 1781.4 | 1918.9 | 2196.0 | 0.00 % |
| verificarDocumento | 9116 | 209.0 | 411.4 | 445.2 | 516.0 | 621.6 | 0.00 % |

| Código HTTP | Respuestas |
| --- | ---: |
| 200 | 27348 |
| 201 | 18232 |
| 202 | 18232 |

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
