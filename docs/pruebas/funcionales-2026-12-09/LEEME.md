# Pruebas funcionales F-01..F-30, ejecución real del 9 de diciembre de 2026

- Ejecución: 2026-12-09, de 14:56:46 a 15:01:48 (UTC-5), en el PC del autor (pila local completa: Supabase, API, motor IDP con Qwen2.5-VL 7B en Ollama, oráculo, Besu QBFT de 4 nodos, EAS).
- Generación de documentos: `uv run idp-ml funcionales --salida <carpeta> --semilla 20261209 --referencia 2026-12-09` (services/idp-ml, commit 54d58fe). Documentos sintéticos marcados como espécimen.
- Ejecutor: `node infra/local/pruebas-funcionales.mjs --casos <carpeta>`.
- Resultado: 20 de 30 coinciden con lo esperado; 11 aprobados, 8 a revisión humana, 11 rechazados. Dictamen: mediana 7,3 s, p95 14,02 s. Atestación (11 aprobados): mediana 10,5 s, p95 17,15 s.

Archivos:
- `resultados.csv`: resultado por caso, transcrito del reporte de la ejecución. Los originales del ejecutor (resultados.json con las transacciones y los UID de EAS, resultados.csv y resumen.md) quedaron en el PC, en la carpeta `resultados` junto al casos.json de la corrida.
- `resumen.json`: cifras agregadas y entorno.
- `casos.json` y `documentos/`: los 30 documentos regenerados con la misma semilla y fecha de referencia (las imágenes son idénticas; los PDF pueden diferir en bytes por metadatos).
