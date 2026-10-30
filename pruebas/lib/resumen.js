// Resumen de una ejecución de k6 en Markdown y JSON, para la evidencia de la tesis (docs/pruebas).
// Sin dependencias remotas (jslib): las pruebas corren sin acceso a internet.

const ms = (v) => (v === undefined ? "-" : v.toFixed(1));
const pct = (v) => (v === undefined ? "-" : `${(v * 100).toFixed(2)} %`);

function filasPorOperacion(metricas) {
  const filas = [];
  for (const [nombre, metrica] of Object.entries(metricas)) {
    const m = /^http_req_duration\{operacion:([^}]+)\}$/.exec(nombre);
    if (!m) continue;
    const v = metrica.values;
    const fallidas = metricas[`http_req_failed{operacion:${m[1]}}`]?.values;
    const peticiones = metricas[`http_reqs{operacion:${m[1]}}`]?.values;
    filas.push(
      `| ${m[1]} | ${peticiones?.count ?? "-"} | ${ms(v.med)} | ${ms(v["p(90)"])} | ${ms(v["p(95)"])} | ${ms(v["p(99)"])} | ${ms(v.max)} | ${pct(fallidas?.rate)} |`,
    );
  }
  return filas.sort();
}

function umbrales(metricas) {
  const filas = [];
  for (const [nombre, metrica] of Object.entries(metricas)) {
    for (const [expresion, resultado] of Object.entries(metrica.thresholds ?? {})) {
      filas.push(`| \`${nombre}\` | \`${expresion}\` | ${resultado.ok ? "cumple" : "**no cumple**"} |`);
    }
  }
  return filas.sort();
}

function contadoresDeEstado(metricas) {
  return Object.entries(metricas)
    .map(([nombre, m]) => [/^respuestas_(\d{3})$/.exec(nombre)?.[1], m.values.count])
    .filter(([codigo]) => codigo)
    .sort()
    .map(([codigo, n]) => `| ${codigo} | ${n} |`);
}

/** Markdown con el resumen general, la latencia por operación, los códigos de estado y los umbrales. */
export function resumenMarkdown(titulo, datos, contexto = {}) {
  const m = datos.metrics;
  const d = m.http_req_duration?.values ?? {};
  const duracionS = (datos.state?.testRunDurationMs ?? 0) / 1000;
  const lineas = [
    `## ${titulo}`,
    "",
    ...Object.entries(contexto).map(([k, v]) => `- ${k}: ${v}`),
    `- Duración: ${duracionS.toFixed(0)} s`,
    `- Peticiones: ${m.http_reqs?.values.count ?? 0} (${(m.http_reqs?.values.rate ?? 0).toFixed(1)} por segundo)`,
    `- Iteraciones: ${m.iterations?.values.count ?? 0}`,
    `- VU máximos: ${m.vus_max?.values.max ?? "-"}`,
    `- Peticiones fallidas: ${pct(m.http_req_failed?.values.rate)}`,
    `- Latencia global: mediana ${ms(d.med)} ms, p95 ${ms(d["p(95)"])} ms, p99 ${ms(d["p(99)"])} ms, máx. ${ms(d.max)} ms`,
    "",
  ];
  const operaciones = filasPorOperacion(m);
  if (operaciones.length > 0) {
    lineas.push(
      "| Operación | Peticiones | Mediana (ms) | p90 (ms) | p95 (ms) | p99 (ms) | Máx. (ms) | Fallidas |",
      "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
      ...operaciones,
      "",
    );
  }
  const estados = contadoresDeEstado(m);
  if (estados.length > 0) {
    lineas.push("| Código HTTP | Respuestas |", "| --- | ---: |", ...estados, "");
  }
  const u = umbrales(m);
  if (u.length > 0) lineas.push("| Métrica | Umbral | Resultado |", "| --- | --- | --- |", ...u, "");
  return lineas.join("\n");
}

/**
 * Salidas de `handleSummary`: Markdown en la consola y, si existe PRUEBAS_RESULTADOS, Markdown y JSON en ese
 * directorio con el nombre de la prueba.
 */
export function salidas(nombre, titulo, datos, contexto) {
  const md = resumenMarkdown(titulo, datos, contexto);
  const destino = __ENV.PRUEBAS_RESULTADOS;
  const archivos = { stdout: `\n${md}\n` };
  if (destino) {
    archivos[`${destino}/${nombre}.md`] = md;
    archivos[`${destino}/${nombre}.json`] = JSON.stringify(datos, null, 2);
  }
  return archivos;
}
