## Pruebas de seguridad del gateway

- Nota: las respuestas 4xx son el resultado esperado de casi todos los casos; el umbral es que se cumplan los controles
- Duración: 0 s
- Peticiones: 111 (260.2 por segundo)
- Iteraciones: 1
- VU máximos: -
- Peticiones fallidas: 72.97 %
- Latencia global: mediana 1.3 ms, p95 7.2 ms, p99 - ms, máx. 31.7 ms

| Código HTTP | Respuestas |
| --- | ---: |
| 201 | 2 |
| 403 | 5 |
| 413 | 1 |

| Métrica | Umbral | Resultado |
| --- | --- | --- |
| `checks` | `rate==1` | cumple |
