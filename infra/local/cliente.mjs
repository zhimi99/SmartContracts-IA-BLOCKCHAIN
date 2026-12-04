#!/usr/bin/env node
// Cliente de la pila local (infra/local): tokens de prueba, validación directa en el motor IDP y un flujo de
// punta a punta contra la API. Solo usa Node 22 (fetch, FormData, crypto): no necesita `pnpm install`.
//
//   node infra/local/cliente.mjs salud
//   node infra/local/cliente.mjs token <ADMIN|ARRENDADOR|ARRENDATARIO|AUDITOR>
//   node infra/local/cliente.mjs validar <TIPO> <archivo> [--nombre "..."] [--identificacion 0102030405]
//   node infra/local/cliente.mjs demo --corpus <carpeta del corpus sintético> [--sin-aprobar-revisiones] [--reintentos 2]
//
// Lee infra/local/.env.local (generado por `local.sh preparar`). Con Supabase local, los tokens son los de Supabase
// Auth (inicio de sesión de <rol>@bemani.local); sin él, cliente.mjs los firma con el secreto HS256 de la pila.
import { createHmac, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = dirname(fileURLToPath(import.meta.url));
const ARCHIVO_ENV = process.env.LOCAL_ENV ?? join(DIR, ".env.local");
const TIPOS = ["CEDULA", "CONTRATO_ARRIENDO", "ROL_DE_PAGOS", "CERTIFICADO_PROPIEDAD", "PLANILLA_SERVICIOS"];
const ROLES = ["ADMIN", "ARRENDADOR", "ARRENDATARIO", "AUDITOR"];
const MIME = { ".pdf": "application/pdf", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png" };

class ErrorCliente extends Error {}

// --- Configuración ---------------------------------------------------------------------------------------

function leerEnv(archivo) {
  if (!existsSync(archivo)) {
    throw new ErrorCliente(`Falta ${archivo}: ejecuta primero infra/local/local.sh preparar`);
  }
  const env = {};
  for (const linea of readFileSync(archivo, "utf8").split(/\r?\n/)) {
    const m = linea.match(/^\s*([A-Z0-9_]+)=(.*)$/);
    if (!m) continue;
    let valor = m[2].trim();
    if (/^'.*'$/.test(valor) || /^".*"$/.test(valor)) valor = valor.slice(1, -1);
    env[m[1]] = valor;
  }
  return env;
}

function configuracion() {
  const env = leerEnv(ARCHIVO_ENV);
  const supabase = env.LOCAL_SUPABASE === "1";
  const requeridas = supabase
    ? ["LOCAL_SUPABASE_URL", "LOCAL_SUPABASE_ANON_KEY", "LOCAL_CLAVE_USUARIOS", "IDP_TOKEN_SERVICIO"]
    : ["SUPABASE_JWT_SECRET", "SUPABASE_JWT_ISSUER", "IDP_TOKEN_SERVICIO", "LOCAL_ADMIN_ID"];
  const faltan = requeridas.filter((n) => !env[n]);
  if (faltan.length > 0) throw new ErrorCliente(`${ARCHIVO_ENV} no tiene ${faltan.join(", ")}`);
  return {
    env,
    supabaseUrl: supabase ? env.LOCAL_SUPABASE_URL.replace(/\/+$/, "") : undefined,
    apiUrl: (process.env.LOCAL_API_URL ?? env.LOCAL_API_URL ?? "http://127.0.0.1:3000").replace(/\/+$/, ""),
    idpUrl: (process.env.LOCAL_IDP_URL ?? env.LOCAL_IDP_URL ?? "http://127.0.0.1:8000").replace(/\/+$/, ""),
    oraculoUrl: (process.env.LOCAL_ORACULO_URL ?? env.LOCAL_ORACULO_URL ?? "http://127.0.0.1:8081").replace(
      /\/+$/,
      "",
    ),
    usuarios: {
      ADMIN: env.LOCAL_ADMIN_ID,
      ARRENDADOR: env.LOCAL_ARRENDADOR_ID,
      ARRENDATARIO: env.LOCAL_ARRENDATARIO_ID,
      AUDITOR: env.LOCAL_AUDITOR_ID,
    },
  };
}

// --- Tokens de usuario --------------------------------------------------------------------------------------

const b64url = (dato) => Buffer.from(dato).toString("base64url");

/** Token del usuario de prueba con ese rol: de Supabase Auth local o, sin él, firmado aquí con HS256. */
async function tokenUsuario(cfg, rol) {
  if (!ROLES.includes(rol)) throw new ErrorCliente(`Rol desconocido: ${rol}. Usa ${ROLES.join(", ")}`);
  return cfg.supabaseUrl ? tokenSupabase(cfg, rol) : tokenFirmado(cfg, rol);
}

async function tokenSupabase(cfg, rol) {
  const correo = `${rol.toLowerCase()}@bemani.local`;
  let respuesta;
  try {
    respuesta = await fetch(`${cfg.supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: cfg.env.LOCAL_SUPABASE_ANON_KEY, "content-type": "application/json" },
      body: JSON.stringify({ email: correo, password: cfg.env.LOCAL_CLAVE_USUARIOS }),
    });
  } catch (error) {
    throw new ErrorCliente(`Supabase local no responde en ${cfg.supabaseUrl} (${error.cause?.code ?? error.message})`);
  }
  const cuerpo = await respuesta.json().catch(() => ({}));
  if (!respuesta.ok || !cuerpo.access_token) {
    throw new ErrorCliente(`Supabase no dio sesión a ${correo}: ${cuerpo.msg ?? cuerpo.error_description ?? respuesta.status}`);
  }
  return cuerpo.access_token;
}

function tokenFirmado(cfg, rol, horas = 12) {
  const ahora = Math.floor(Date.now() / 1000);
  const cabecera = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const carga = b64url(
    JSON.stringify({
      sub: cfg.usuarios[rol],
      iss: cfg.env.SUPABASE_JWT_ISSUER,
      aud: cfg.env.SUPABASE_JWT_AUDIENCE || "authenticated",
      role: "authenticated",
      aal: "aal1",
      app_metadata: { gobernanza_role: rol },
      iat: ahora,
      exp: ahora + horas * 3600,
    }),
  );
  const firma = createHmac("sha256", cfg.env.SUPABASE_JWT_SECRET).update(`${cabecera}.${carga}`).digest();
  return `${cabecera}.${carga}.${b64url(firma)}`;
}

// --- HTTP -------------------------------------------------------------------------------------------------

async function llamar(url, { metodo = "GET", token, json, formulario, esperado, apikey } = {}) {
  const cabeceras = {};
  if (apikey) cabeceras.apikey = apikey;
  if (token) cabeceras.authorization = `Bearer ${token}`;
  if (metodo === "POST") cabeceras["idempotency-key"] = randomUUID();
  let body;
  if (json !== undefined) {
    cabeceras["content-type"] = "application/json";
    body = JSON.stringify(json);
  } else if (formulario) {
    body = formulario;
  }
  let respuesta;
  try {
    respuesta = await fetch(url, { method: metodo, headers: cabeceras, body });
  } catch (error) {
    throw new ErrorCliente(`${metodo} ${url}: sin respuesta (${error.cause?.code ?? error.message})`);
  }
  const texto = await respuesta.text();
  let cuerpo;
  try {
    cuerpo = texto ? JSON.parse(texto) : undefined;
  } catch {
    cuerpo = texto;
  }
  if (esperado && !esperado.includes(respuesta.status)) {
    const detalle = typeof cuerpo === "object" ? (cuerpo.detail ?? cuerpo.title ?? JSON.stringify(cuerpo)) : cuerpo;
    throw new ErrorCliente(`${metodo} ${new URL(url).pathname} respondió ${respuesta.status}: ${detalle}`);
  }
  return { codigo: respuesta.status, cuerpo };
}

async function formularioArchivo(campos, archivo) {
  const tipoMime = MIME[extname(archivo).toLowerCase()];
  if (!tipoMime) throw new ErrorCliente(`Formato no admitido: ${archivo} (PDF, JPEG o PNG)`);
  const datos = await readFile(archivo);
  const formulario = new FormData();
  for (const [clave, valor] of Object.entries(campos)) {
    if (valor !== undefined && valor !== "") formulario.append(clave, valor);
  }
  formulario.append("archivo", new Blob([datos], { type: tipoMime }), basename(archivo));
  return formulario;
}

const pausa = (ms) => new Promise((listo) => setTimeout(listo, ms));

/** Repite `prueba` hasta que devuelva un valor; falla al vencer el plazo. */
async function hasta(descripcion, prueba, { plazoMs = 15 * 60_000, intervaloMs = 2_000 } = {}) {
  const limite = Date.now() + plazoMs;
  let ultimo = "";
  for (;;) {
    const valor = await prueba();
    if (valor) return valor;
    if (Date.now() > limite) throw new ErrorCliente(`Se agotó la espera: ${descripcion}`);
    const marca = `  … esperando ${descripcion}`;
    if (marca !== ultimo) console.log(marca);
    ultimo = marca;
    await pausa(intervaloMs);
  }
}

// --- Comandos ---------------------------------------------------------------------------------------------

async function salud(cfg) {
  let todoBien = true;
  const servicios = [
    ["API", `${cfg.apiUrl}/salud`],
    ["Motor IDP", `${cfg.idpUrl}/salud`],
    ["Oráculo", `${cfg.oraculoUrl}/salud`],
  ];
  if (cfg.supabaseUrl) servicios.push(["Supabase", `${cfg.supabaseUrl}/auth/v1/health`]);
  for (const [nombre, url] of servicios) {
    try {
      const r = await llamar(url, nombre === "Supabase" ? { apikey: cfg.env.LOCAL_SUPABASE_ANON_KEY } : {});
      const bien = r.codigo === 200;
      todoBien &&= bien;
      console.log(`${bien ? "✔" : "✘"} ${nombre.padEnd(10)} ${r.codigo} ${JSON.stringify(r.cuerpo)}`);
    } catch (error) {
      todoBien = false;
      console.log(`✘ ${nombre.padEnd(10)} ${error.message}`);
    }
  }
  return todoBien;
}

async function validar(cfg, tipo, archivo, opciones) {
  if (!TIPOS.includes(tipo)) throw new ErrorCliente(`Tipo desconocido: ${tipo}. Usa ${TIPOS.join(", ")}`);
  const formulario = await formularioArchivo(
    { tipo, nombreDeclarado: opciones.nombre, identificacionDeclarada: opciones.identificacion },
    resolve(archivo),
  );
  console.log(`Validando ${archivo} como ${tipo} en ${cfg.idpUrl} (el archivo no sale de tu equipo salvo que el extractor sea claude)…`);
  const inicio = Date.now();
  const r = await llamar(`${cfg.idpUrl}/v1/validaciones`, {
    metodo: "POST",
    token: cfg.env.IDP_TOKEN_SERVICIO,
    formulario,
    esperado: [200],
  });
  imprimirValidacion(r.cuerpo);
  console.log(`  tiempo      ${((Date.now() - inicio) / 1000).toFixed(1)} s`);
}

function imprimirValidacion(v) {
  console.log(`  decisión    ${v.decision}  (score ${v.score}, ${v.modelVersion})`);
  for (const h of v.hallazgos ?? []) console.log(`  hallazgo    [${h.severidad}] ${h.campo}: ${h.mensaje ?? h.codigo}`);
  const campos = Object.entries(v.camposExtraidos ?? {});
  if (campos.length > 0) {
    console.log("  campos extraídos:");
    for (const [campo, valor] of campos) console.log(`    ${campo.padEnd(22)} ${valor ?? "—"}`);
  }
}

/** Elige del corpus sintético un documento VÁLIDO y vigente hoy de cada tipo pedido. */
function elegirDelCorpus(corpus, tipo, excluir = new Set()) {
  const csv = join(corpus, `${tipo.toLowerCase()}.csv`);
  if (!existsSync(csv)) throw new ErrorCliente(`No encuentro ${csv}: --corpus debe apuntar al corpus descomprimido`);
  const [cabecera, ...filas] = parsearCsv(readFileSync(csv, "utf8"));
  const hoy = new Date().toISOString().slice(0, 10);
  const mesActual = hoy.slice(0, 7);
  const candidatos = filas
    .map((fila) => Object.fromEntries(cabecera.map((c, i) => [c, fila[i] ?? ""])))
    .filter((f) => f.etiqueta === "VALIDO" && f.tecnica === "ninguna" && !excluir.has(f.archivo))
    // El corpus se generó con una fecha de referencia: se descartan documentos emitidos «en el futuro».
    .filter((f) => !f.fechaEmision || f.fechaEmision <= hoy)
    .filter((f) => !f.periodo || f.periodo <= mesActual)
    .filter((f) => !f.fechaExpiracion || f.fechaExpiracion > hoy)
    .sort((a, b) => (a.particion === "prueba" ? -1 : 0) - (b.particion === "prueba" ? -1 : 0));
  if (candidatos.length === 0) throw new ErrorCliente(`El corpus no tiene un ${tipo} válido y vigente hoy`);
  return { ...candidatos[0], ruta: join(corpus, candidatos[0].archivo) };
}

function parsearCsv(texto) {
  const filas = [];
  let fila = [];
  let celda = "";
  let comillas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (comillas) {
      if (c === '"' && texto[i + 1] === '"') {
        celda += '"';
        i++;
      } else if (c === '"') comillas = false;
      else celda += c;
    } else if (c === '"') comillas = true;
    else if (c === ",") {
      fila.push(celda);
      celda = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && texto[i + 1] === "\n") i++;
      fila.push(celda);
      if (fila.some((v) => v !== "")) filas.push(fila);
      fila = [];
      celda = "";
    } else celda += c;
  }
  if (celda !== "" || fila.length > 0) filas.push([...fila, celda]);
  return filas;
}

const fecha = (d) => d.toISOString().slice(0, 10);
const usd = (monto) => ({ monto, moneda: "USD" });

async function demo(cfg, opciones) {
  if (!opciones.corpus) throw new ErrorCliente("Falta --corpus <carpeta del corpus sintético descomprimido>");
  const corpus = resolve(opciones.corpus);
  const aprobarRevisiones = !opciones["sin-aprobar-revisiones"];
  // Todos los documentos de la demo son VÁLIDOS en el corpus: un rechazo es un falso rechazo del extractor (más
  // probable con un modelo local pequeño). La demo lo registra y sube otro del mismo tipo, como haría la parte.
  const reintentos = Number(opciones.reintentos ?? 2);
  if (!Number.isInteger(reintentos) || reintentos < 0) throw new ErrorCliente("--reintentos debe ser un entero ≥ 0");
  const t = {};
  for (const rol of ROLES) t[rol] = await tokenUsuario(cfg, rol);
  const api = (ruta, o = {}) => llamar(`${cfg.apiUrl}${ruta}`, o);
  const explorador = cfg.env.API_EXPLORADOR_URL?.replace(/\/+$/, "");
  const enlace = (tx) => (explorador && tx ? `${explorador}/tx/${tx}` : (tx ?? "—"));

  console.log("1. Salud de los servicios");
  if (!(await salud(cfg))) throw new ErrorCliente("Algún servicio no responde: revisa `local.sh estado`");

  console.log("\n2. Expediente: el arrendador lo crea y agrega al arrendatario");
  const expediente = (
    await api("/v1/expedientes", {
      metodo: "POST",
      token: t.ARRENDADOR,
      json: { externalPropertyId: `bemani-demo-${Date.now()}` },
      esperado: [201],
    })
  ).cuerpo;
  console.log(`  expediente  ${expediente.id}`);
  await api(`/v1/expedientes/${expediente.id}/partes`, {
    metodo: "POST",
    token: t.ARRENDADOR,
    json: { externalUserId: cfg.usuarios.ARRENDATARIO, rol: "ARRENDATARIO" },
    esperado: [201],
  });

  console.log("\n3. Documentos del corpus sintético (válidos y vigentes hoy)");
  const usados = new Set();
  const plan = [
    ["ARRENDADOR", "CEDULA"],
    ["ARRENDADOR", "CERTIFICADO_PROPIEDAD"],
    ["ARRENDATARIO", "CEDULA"],
    ["ARRENDATARIO", "ROL_DE_PAGOS"],
  ];
  const subidos = new Map();
  const subir = async (rol, tipo, intento = 0) => {
    const elegido = elegirDelCorpus(corpus, tipo, usados);
    usados.add(elegido.archivo);
    const formulario = await formularioArchivo({ tipo }, elegido.ruta);
    const r = await api(`/v1/expedientes/${expediente.id}/documentos`, {
      metodo: "POST",
      token: t[rol],
      formulario,
      esperado: [202],
    });
    subidos.set(r.cuerpo.id, { rol, tipo, archivo: elegido.archivo, intento });
    console.log(`  ${rol.padEnd(12)} ${tipo.padEnd(22)} ${elegido.archivo}  → ${r.cuerpo.id}`);
  };
  for (const [rol, tipo] of plan) await subir(rol, tipo);

  console.log("\n4. Validación con IA y atestación on-chain");
  const leerExpediente = async () =>
    (await api(`/v1/expedientes/${expediente.id}`, { token: t.ADMIN, esperado: [200] })).cuerpo;
  const revisados = new Set();
  const falsosRechazos = [];
  const final = await hasta("documentos validados y atestados", async () => {
    const e = await leerExpediente();
    for (const d of e.documentos) {
      if (d.estado === "RECHAZADO" && !revisados.has(d.id)) {
        revisados.add(d.id);
        const subido = subidos.get(d.id);
        const v = await api(`/v1/documentos/${d.id}/validacion`, { token: t.ADMIN });
        console.log(`  ✘ ${d.tipo} rechazado (${subido?.archivo ?? d.id}): ${d.motivoRechazo ?? ""}`);
        if (v.codigo === 200) imprimirValidacion(v.cuerpo);
        if (!subido || subido.intento >= reintentos) {
          throw new ErrorCliente("Un documento fue rechazado: revisa los hallazgos y los registros del IDP");
        }
        falsosRechazos.push({
          ...subido,
          hallazgos: v.codigo === 200 ? v.cuerpo.hallazgos.map((h) => `${h.campo}: ${h.mensaje ?? h.codigo}`) : [],
        });
        console.log(`    es VÁLIDO en el corpus (falso rechazo): ${subido.rol} sube otro ${d.tipo}`);
        await subir(subido.rol, d.tipo, subido.intento + 1);
      }
      if (d.estado === "REVISION_HUMANA" && !revisados.has(d.id)) {
        revisados.add(d.id);
        const v = (await api(`/v1/documentos/${d.id}/validacion`, { token: t.ADMIN, esperado: [200] })).cuerpo;
        console.log(`  ⚠ ${d.tipo} en revisión humana (score ${v.score}):`);
        for (const h of v.hallazgos) console.log(`      [${h.severidad}] ${h.campo}: ${h.mensaje ?? h.codigo}`);
        if (!aprobarRevisiones) throw new ErrorCliente("Revisión humana pendiente (--sin-aprobar-revisiones)");
        await api(`/v1/validaciones/${v.id}/decision`, {
          metodo: "POST",
          token: t.ADMIN,
          json: { decision: "APROBADO", motivo: "Revisión manual del administrador en la demo local" },
          esperado: [200],
        });
        console.log("    el administrador lo aprueba con su firma EIP-712");
      }
    }
    return e.estado === "APROBADO" ? e : undefined;
  });
  const atestados = final.documentos.filter((d) => d.estado === "ATESTADO");
  for (const d of atestados) {
    const v = (await api(`/v1/documentos/${d.id}/validacion`, { token: t.ADMIN, esperado: [200] })).cuerpo;
    const humano = v.revisionHumana ? ", revisión humana" : "";
    console.log(`  ✔ ${d.tipo.padEnd(22)} ${v.decision} score ${v.score}${humano}  EAS ${d.atestacion?.easUid}`);
    console.log(`    tx ${enlace(d.atestacion?.txHash)}`);
  }
  console.log(`  expediente  ${final.estado}`);
  if (falsosRechazos.length > 0) {
    console.log(`  falsos rechazos del extractor: ${falsosRechazos.length}`);
    for (const f of falsosRechazos) console.log(`    ${f.tipo.padEnd(22)} ${f.archivo}  ${f.hallazgos.join(" · ")}`);
  }

  const huella = atestados[0].huella;
  const publica = await api(`/v1/verificar/${huella}`, { esperado: [200] });
  console.log(`  verificación pública de ${huella.slice(0, 18)}…: ${JSON.stringify(publica.cuerpo)}`);

  console.log("\n5. Contrato inteligente: generación, firmas y activación");
  const hoy = new Date();
  const inicio = fecha(hoy);
  const fin = fecha(new Date(Date.UTC(hoy.getUTCFullYear() + 1, hoy.getUTCMonth(), hoy.getUTCDate() - 1)));
  const canon = usd("450.00");
  const generado = (
    await api(`/v1/expedientes/${expediente.id}/contrato`, {
      metodo: "POST",
      token: t.ARRENDADOR,
      json: { canonMensual: canon, deposito: usd("900.00"), inicio, fin, diaDePago: 5 },
      esperado: [201],
    })
  ).cuerpo;
  const contratoId = generado.id;
  console.log(`  contrato    ${contratoId} (${inicio} a ${fin}, canon 450 USD, depósito 900 USD)`);
  const leerContrato = async () =>
    (await api(`/v1/contratos/${contratoId}`, { token: t.ADMIN, esperado: [200] })).cuerpo;
  const cuando = (estado) =>
    hasta(`contrato ${estado}`, async () => {
      const c = await leerContrato();
      if (c.motivoRechazo && c.estado === "BORRADOR") throw new ErrorCliente(`El oráculo rechazó: ${c.motivoRechazo}`);
      return c.estado === estado ? c : undefined;
    });
  const validado = await cuando("VALIDADO");
  console.log(`  VALIDADO    arriendo #${validado.onChain?.tokenId} en el LeaseManager ${validado.onChain?.leaseAddress ?? ""}`);
  console.log(`              tx ${enlace(validado.onChain?.txHash)}`);
  for (const rol of ["ARRENDADOR", "ARRENDATARIO"]) {
    await api(`/v1/contratos/${contratoId}/firmas`, {
      metodo: "POST",
      token: t[rol],
      json: { aceptaTerminos: true },
      esperado: [202],
    });
  }
  const firmado = await cuando("FIRMADO");
  for (const f of firmado.firmas) console.log(`  firma       ${f.rol.padEnd(12)} tx ${enlace(f.txHash)}`);
  await api(`/v1/contratos/${contratoId}/activacion`, {
    metodo: "POST",
    token: t.ADMIN,
    json: { fechaRecepcion: inicio, referenciaExterna: validado.pagosHabilitados ? "DEMO-LOCAL-DEPOSITO" : "DEMO-LOCAL-ACTA" },
    esperado: [202],
  });
  const activo = await cuando("ACTIVO");
  if (!activo.pagosHabilitados) {
    // ADR 0030: sin el módulo de pagos, la cadena es el registro del contrato aprobado y termina aquí.
    console.log("  ACTIVO      el administrador confirmó la entrada en vigencia (sin depósito: módulo de pagos apagado)");
    console.log("\n✔ Flujo de punta a punta completado: documentos atestados y contrato registrado on-chain.");
    console.log(`  Tokens para seguir probando a mano: node infra/local/cliente.mjs token ADMIN`);
    console.log(`  Expediente ${expediente.id} · contrato ${contratoId}`);
    return;
  }
  console.log("  ACTIVO      el administrador confirmó el depósito");

  console.log("\n6. Pago del primer período: lo informa el arrendatario y lo aprueba el administrador");
  const contrato = await leerContrato();
  const periodo = contrato.calendario[0];
  const pago = (
    await api(`/v1/contratos/${contratoId}/pagos`, {
      metodo: "POST",
      token: t.ARRENDATARIO,
      json: { periodo: periodo.periodo, monto: canon, fechaPago: inicio, referenciaExterna: "DEMO-LOCAL-PAGO-1" },
      esperado: [202],
    })
  ).cuerpo;
  console.log(`  solicitud   ${pago.id} (${pago.estado}, vence ${periodo.vence})`);
  await api(`/v1/solicitudes/${pago.id}/decision`, {
    metodo: "POST",
    token: t.ADMIN,
    json: { decision: "APROBADO", motivo: "Transferencia verificada en la demo local" },
    esperado: [200],
  });
  const registrado = await hasta("pago registrado on-chain", async () => {
    const r = await api(`/v1/contratos/${contratoId}/pagos`, { token: t.ADMIN, esperado: [200] });
    const p = r.cuerpo.items.find((x) => x.id === pago.id);
    if (p?.estado === "RECHAZADO") throw new ErrorCliente(`Pago rechazado: ${p.motivoRechazo}`);
    return p?.estado === "REGISTRADO" ? p : undefined;
  });
  const despues = await leerContrato();
  console.log(`  REGISTRADO  multa ${registrado.multa?.monto ?? "0.00"} USD, tx ${enlace(registrado.txHash)}`);
  console.log(`  on-chain    períodos pagados ${despues.onChain?.periodosPagados}, deuda ${despues.onChain?.deuda?.monto} USD`);

  console.log("\n✔ Flujo de punta a punta completado.");
  console.log(`  Tokens para seguir probando a mano: node infra/local/cliente.mjs token ADMIN`);
  console.log(`  Expediente ${expediente.id} · contrato ${contratoId}`);
}

// --- Entrada ----------------------------------------------------------------------------------------------

function opcionesDe(argumentos) {
  const posicionales = [];
  const opciones = {};
  for (let i = 0; i < argumentos.length; i++) {
    const a = argumentos[i];
    if (a.startsWith("--")) {
      const clave = a.slice(2);
      const siguiente = argumentos[i + 1];
      if (siguiente !== undefined && !siguiente.startsWith("--")) {
        opciones[clave] = siguiente;
        i++;
      } else opciones[clave] = true;
    } else posicionales.push(a);
  }
  return { posicionales, opciones };
}

const AYUDA = readFileSync(fileURLToPath(import.meta.url), "utf8")
  .split("\n")
  .slice(1)
  .filter((l, i, todas) => todas.slice(0, i + 1).every((x) => x.startsWith("//")))
  .map((l) => l.replace(/^\/\/ ?/, ""))
  .join("\n");

async function principal() {
  const [comando, ...resto] = process.argv.slice(2);
  const { posicionales, opciones } = opcionesDe(resto);
  switch (comando) {
    case "salud":
      return (await salud(configuracion())) ? 0 : 1;
    case "token":
      console.log(await tokenUsuario(configuracion(), (posicionales[0] ?? "").toUpperCase()));
      return 0;
    case "validar": {
      const [tipo, archivo] = posicionales;
      if (!tipo || !archivo) throw new ErrorCliente("Uso: validar <TIPO> <archivo>");
      await validar(configuracion(), tipo.toUpperCase(), archivo, opciones);
      return 0;
    }
    case "demo":
      await demo(configuracion(), opciones);
      return 0;
    default:
      console.log(AYUDA);
      return comando ? 1 : 0;
  }
}

principal().then(
  (codigo) => process.exit(codigo),
  (error) => {
    console.error(`\n✘ ${error instanceof ErrorCliente ? error.message : (error.stack ?? error)}`);
    process.exit(1);
  },
);
