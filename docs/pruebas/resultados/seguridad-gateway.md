## Pruebas de seguridad del gateway

- Nota: las respuestas 4xx son el resultado esperado de casi todos los casos; el umbral es que se cumplan los controles
- Duración: 2 s
- Peticiones: 111 (61.0 por segundo)
- Iteraciones: 1
- VU máximos: 1
- Peticiones fallidas: 72.97 %
- Latencia global: mediana 2.1 ms, p95 18.6 ms, p99 - ms, máx. 609.1 ms

| Código HTTP | Respuestas |
| --- | ---: |
| 201 | 2 |
| 403 | 5 |
| 413 | 1 |

| Métrica | Umbral | Resultado |
| --- | --- | --- |
| `checks` | `rate==1` | cumple |
