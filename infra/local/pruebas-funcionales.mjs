#!/usr/bin/env node
// Ejecuta las 30 pruebas funcionales F-01..F-30 (sección 5.3.6 de la tesis) contra la pila local completa:
// API, motor IDP con el modelo local, oráculo y red Besu. Los documentos los genera
// `uv run idp-ml funcionales --salida <carpeta>` (services/idp-ml); aquí solo se suben y se mide.
//
//   node infra/local/pruebas-funcionales.mjs --casos <carpeta con casos.json> [--salida <carpeta>] [--sin-calentar]
//
// Por cada caso: el arrendador crea un expediente nuevo, agrega al arrendatario con sus datos declarados, el
// arrendatario sube el documento y el script consulta el expediente cada 0,5 s hasta el dictamen. El tiempo de
// procesamiento va desde la carga (POST) hasta que la API muestra el dictamen; si el documento se aprueba, también
// se espera la atestación on-chain y se guarda su transacción. Resultado: resultados.json, resultados.csv y
// resumen.md en --salida. Solo usa Node 22, sin dependencias.
import { createHmac, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hostname, cpus, totalmem } from "node:os";

const DIR = dirname(fileURLToPath(import.meta.url));
const ARCHIVO_ENV = process.env.LOCAL_ENV ?? join(DIR, ".env.local");
const MIME = { ".pdf": "application/pdf", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png" };
const FINALES = new Set(["APROBADO", "ATESTADO", "REVISION_HUMANA", "RECHAZADO"]);
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

function argumentos(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    const clave = argv[i].slice(2);
    const sig = argv[i + 1];
    if (sig === undefined || sig.startsWith("--")) o[clave] = true;
    else {
      o[clave] = sig;
      i++;
    }
  }
  return o;
}

function leerEnv(archivo) {
  if (!existsSync(archivo)) throw new Error(`Falta ${archivo}: ejecuta primero infra/local/local.sh preparar`);
  const env = {};
  for (const linea of readFileSync(archivo, "utf8").split(/\r?\n/)) {
    const m = linea.match(/^\s*([A-Z0-9_]+)=(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if (/^'.*'$/.test(v) || /^".*"$/.test(v)) v = v.slice(1, -1);
    env[m[1]] = v;
  }
  return env;
}

const env = leerEnv(ARCHIVO_ENV);
const supabaseUrl = env.LOCAL_SUPABASE === "1" ? env.LOCAL_SUPABASE_URL.replace(/\/+$/, "") : undefined;
const apiUrl = (process.env.LOCAL_API_URL ?? env.LOCAL_API_URL ?? "http://127.0.0.1:3000").replace(/\/+$/, "");
const b64url = (d) => Buffer.from(d).toString("base64url");

async function token(rol) {
  if (supabaseUrl) {
    const r = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: env.LOCAL_SUPABASE_ANON_KEY, "content-type": "application/json" },
      body: JSON.stringify({ email: `${rol.toLowerCase()}@bemani.local`, password: env.LOCAL_CLAVE_USUARIOS }),
    });
    const c = await r.json();
    if (!r.ok || !c.access_token) throw new Error(`Supabase no dio sesión a ${rol}: ${r.status}`);
    return c.access_token;
  }
  const ahora = Math.floor(Date.now() / 1000);
  const ids = { ADMIN: env.LOCAL_ADMIN_ID, ARRENDADOR: env.LOCAL_ARRENDADOR_ID, ARRENDATARIO: env.LOCAL_ARRENDATARIO_ID };
  const cab = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const carga = b64url(
    JSON.stringify({
      sub: ids[rol], iss: env.SUPABASE_JWT_ISSUER, aud: env.SUPABASE_JWT_AUDIENCE || "authenticated",
      role: "authenticated", aal: "aal1", app_metadata: { gobernanza_role: rol }, iat: ahora, exp: ahora + 12 * 3600,
    }),
  );
  return `${cab}.${carga}.${b64url(createHmac("sha256", env.SUPABASE_JWT_SECRET).update(`${cab}.${carga}`).digest())}`;
}

async function api(ruta, { metodo = "GET", tok, json, formulario, esperado } = {}) {
  const h = { authorization: `Bearer ${tok}` };
  if (metodo === "POST") h["idempotency-key"] = randomUUID();
  let body;
  if (json !== undefined) {
    h["content-type"] = "application/json";
    body = JSON.stringify(json);
  } else body = formulario;
  const r = await fetch(`${apiUrl}${ruta}`, { method: metodo, headers: h, body });
  const t = await r.text();
  let c;
  try {
    c = t ? JSON.parse(t) : undefined;
  } catch {
    c = t;
  }
  if (esperado && !esperado.includes(r.status)) {
    throw new Error(`${metodo} ${ruta} respondió ${r.status}: ${typeof c === "object" ? JSON.stringify(c) : c}`);
  }
  return { codigo: r.status, cuerpo: c };
}

async function ejecutarCaso(caso, carpeta, t, etiqueta = caso.id) {
  const exp = (
    await api("/v1/expedientes", {
      metodo: "POST", tok: t.ARRENDADOR,
      json: { externalPropertyId: `funcional-${etiqueta}-${Date.now()}` }, esperado: [201],
    })
  ).cuerpo;
  const parte = { externalUserId: env.LOCAL_ARRENDATARIO_ID, rol: "ARRENDATARIO" };
  if (caso.nombre_declarado) parte.nombreDeclarado = caso.nombre_declarado;
  if (caso.identificacion_declarada) parte.identificacionDeclarada = caso.identificacion_declarada;
  await api(`/v1/expedientes/${exp.id}/partes`, { metodo: "POST", tok: t.ARRENDADOR, json: parte, esperado: [201] });

  const ruta = join(carpeta, caso.archivo);
  const datos = readFileSync(ruta);
  const f = new FormData();
  f.append("tipo", caso.tipo);
  f.append("archivo", new Blob([datos], { type: MIME[extname(ruta).toLowerCase()] }), basename(ruta));
  const inicio = Date.now();
  const subido = await api(`/v1/expedientes/${exp.id}/documentos`, {
    metodo: "POST", tok: t.ARRENDATARIO, formulario: f, esperado: [202],
  });
  const docId = subido.cuerpo.id;
  let doc;
  let dictamenMs;
  const limite = inicio + 10 * 60_000;
  for (;;) {
    const e = (await api(`/v1/expedientes/${exp.id}`, { tok: t.ADMIN, esperado: [200] })).cuerpo;
    doc = e.documentos.find((d) => d.id === docId);
    if (doc && FINALES.has(doc.estado)) {
      dictamenMs = Date.now() - inicio;
      break;
    }
    if (Date.now() > limite) throw new Error(`${caso.id}: sin dictamen en 10 min (estado ${doc?.estado})`);
    await pausa(500);
  }
  const estadoDictamen = doc.estado;
  let atestacionMs;
  if (doc.estado === "APROBADO") {
    const lim = Date.now() + 3 * 60_000;
    while (Date.now() < lim) {
      await pausa(500);
      const e = (await api(`/v1/expedientes/${exp.id}`, { tok: t.ADMIN, esperado: [200] })).cuerpo;
      doc = e.documentos.find((d) => d.id === docId);
      if (doc.estado !== "APROBADO") break;
    }
    if (doc.estado === "ATESTADO") atestacionMs = Date.now() - inicio;
  }
  const v = await api(`/v1/documentos/${docId}/validacion`, { tok: t.ADMIN });
  const val = v.codigo === 200 ? v.cuerpo : {};
  return {
    id: caso.id,
    descripcion: caso.descripcion,
    tipo: caso.tipo,
    archivo: caso.archivo,
    esperado: caso.esperado,
    esperadoTexto: caso.esperado_texto,
    limitacionConocida: caso.limitacion_conocida,
    decision: val.decision ?? (estadoDictamen === "ATESTADO" ? "APROBADO" : estadoDictamen),
    coincide: caso.esperado.includes(val.decision ?? estadoDictamen),
    score: val.score ?? null,
    modelVersion: val.modelVersion ?? null,
    hallazgos: (val.hallazgos ?? []).map((h) => ({ campo: h.campo, severidad: h.severidad, mensaje: h.mensaje, confianza: h.confianza })),
    estadoFinal: doc.estado,
    motivoRechazo: doc.motivoRechazo ?? null,
    tiempoDictamenS: Math.round(dictamenMs / 100) / 10,
    tiempoAtestacionS: atestacionMs ? Math.round(atestacionMs / 100) / 10 : null,
    txHash: doc.atestacion?.txHash ?? null,
    easUid: doc.atestacion?.easUid ?? null,
    documentoCreadoEn: doc.creadoEn ?? null,
    atestadaEn: doc.atestacion?.atestadaEn ?? null,
    expedienteId: exp.id,
    documentoId: docId,
    inicio: new Date(inicio).toISOString(),
  };
}

function percentil(valores, p) {
  const v = [...valores].sort((a, b) => a - b);
  if (v.length === 0) return null;
  const i = (v.length - 1) * p;
  const a = Math.floor(i);
  return Math.round((v[a] + (v[Math.ceil(i)] - v[a]) * (i - a)) * 100) / 100;
}

async function main() {
  const o = argumentos(process.argv.slice(2));
  if (!o.casos) throw new Error("Falta --casos <carpeta con casos.json>");
  const carpeta = resolve(o.casos);
  const def = JSON.parse(readFileSync(join(carpeta, "casos.json"), "utf8"));
  const salida = resolve(o.salida ?? join(carpeta, "resultados"));
  mkdirSync(salida, { recursive: true });
  const salud = await fetch(`${apiUrl}/salud`).then((r) => r.json()).catch((e) => ({ error: e.message }));
  const saludIdp = await fetch(`${(env.LOCAL_IDP_URL ?? "http://127.0.0.1:8000").replace(/\/+$/, "")}/salud`)
    .then((r) => r.json()).catch((e) => ({ error: e.message }));
  console.log("API", JSON.stringify(salud), "\nIDP", JSON.stringify(saludIdp));
  const t = {};
  for (const rol of ["ADMIN", "ARRENDADOR", "ARRENDATARIO"]) t[rol] = await token(rol);

  if (!o["sin-calentar"]) {
    console.log("Calentamiento (no se cuenta): F-01 una vez para cargar el modelo en memoria…");
    const r = await ejecutarCaso(def.casos[0], carpeta, t, "calentamiento");
    console.log(`  calentamiento: ${r.decision} en ${r.tiempoDictamenS} s`);
  }
  const resultados = [];
  for (const caso of def.casos) {
    try {
      const r = await ejecutarCaso(caso, carpeta, t);
      resultados.push(r);
      console.log(
        `${r.coincide ? "✔" : "✘"} ${r.id} ${r.descripcion.padEnd(58)} esperado ${r.esperadoTexto.padEnd(26)} ` +
          `obtenido ${r.decision.padEnd(16)} score ${r.score} ${r.tiempoDictamenS} s` +
          (r.txHash ? ` tx ${r.txHash.slice(0, 12)}…` : ""),
      );
      for (const h of r.hallazgos) console.log(`     [${h.severidad}] ${h.campo}: ${h.mensaje ?? ""}`);
    } catch (e) {
      resultados.push({ id: caso.id, descripcion: caso.descripcion, error: e.message, coincide: false });
      console.log(`✘ ${caso.id} ERROR ${e.message}`);
    }
    writeFileSync(join(salida, "resultados.json"), JSON.stringify({ resultados }, null, 2));
  }
  const ok = resultados.filter((r) => r.coincide).length;
  const tiempos = resultados.filter((r) => r.tiempoDictamenS != null).map((r) => r.tiempoDictamenS);
  const at = resultados.filter((r) => r.tiempoAtestacionS != null).map((r) => r.tiempoAtestacionS);
  const cuenta = (d) => resultados.filter((r) => r.decision === d).length;
  const resumen = {
    fecha: new Date().toISOString(),
    equipo: { host: hostname(), cpu: cpus()[0]?.model, nucleos: cpus().length, memoriaGB: Math.round(totalmem() / 2 ** 30) },
    entorno: {
      extractor: env.IDP_EXTRACTOR, modelo: env.IDP_LOCAL_MODELO, ocr: env.IDP_OCR, forense: env.IDP_FORENSE,
      modelosTexto: env.IDP_MODELOS_TEXTO || "(vacío: política v2)", chainId: env.IDP_CHAIN_ID,
      saludApi: salud, saludIdp,
    },
    generador: { semilla: def.semilla, referencia: def.referencia, generado: def.generado },
    aciertos: ok, total: resultados.length,
    decisiones: { APROBADO: cuenta("APROBADO"), REVISION_HUMANA: cuenta("REVISION_HUMANA"), RECHAZADO: cuenta("RECHAZADO") },
    tiempoDictamen: { mediana: percentil(tiempos, 0.5), p95: percentil(tiempos, 0.95), min: Math.min(...tiempos), max: Math.max(...tiempos) },
    tiempoAtestacion: at.length ? { n: at.length, mediana: percentil(at, 0.5), p95: percentil(at, 0.95) } : null,
    noCoinciden: resultados.filter((r) => !r.coincide).map((r) => r.id),
  };
  writeFileSync(join(salida, "resultados.json"), JSON.stringify({ resumen, resultados }, null, 2));
  const csv = [
    "id,descripcion,tipo,esperado,obtenido,coincide,score,tiempo_dictamen_s,tiempo_atestacion_s,hallazgos,tx",
    ...resultados.map((r) =>
      [r.id, r.descripcion, r.tipo, r.esperadoTexto, r.decision ?? "ERROR", r.coincide ? "sí" : "no", r.score,
        r.tiempoDictamenS, r.tiempoAtestacionS ?? "", (r.hallazgos ?? []).map((h) => `${h.campo}: ${h.mensaje}`).join(" | "), r.txHash ?? ""]
        .map((x) => `"${String(x ?? "").replaceAll('"', '""')}"`).join(","),
    ),
  ].join("\n");
  writeFileSync(join(salida, "resultados.csv"), csv);
  writeFileSync(join(salida, "resumen.md"), "```json\n" + JSON.stringify(resumen, null, 2) + "\n```\n");
  console.log("\nRESUMEN", JSON.stringify(resumen, null, 2));
  console.log(`\nArchivos en ${salida}`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
