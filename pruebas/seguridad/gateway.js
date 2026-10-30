// Pruebas de seguridad de la API a través del API Gateway (ADR 0020). Una sola iteración con casos independientes:
// cada caso es un grupo y cada control, un check. El umbral exige que se cumplan todos.
//
// Cubre transporte (redirección a HTTPS), cabeceras OWASP, exposición de rutas internas, CORS, tamaños de cuerpo,
// caracteres codificados, límites de peticiones, autenticación (JWT alterados) y autorización (IDOR, roles).
// El cifrado TLS se comprueba aparte con pruebas/seguridad/tls.sh (k6 fija la versión TLS para toda la prueba).
import { check, group } from "k6";
import http from "k6/http";
import {
  agregarParte,
  crearExpediente,
  firmarJwt,
  obtenerExpediente,
  pdfSintetico,
  subirDocumento,
  tokenUsuario,
  URL_GATEWAY as G,
  URL_GATEWAY_HTTP,
  uuid,
} from "../lib/comun.js";
import { salidas } from "../lib/resumen.js";

export const options = {
  scenarios: { seguridad: { executor: "shared-iterations", vus: 1, iterations: 1, maxDuration: "5m" } },
  thresholds: { checks: ["rate==1"] },
  insecureSkipTLSVerify: true,
};

const ORIGEN_PERMITIDO = __ENV.PRUEBAS_ORIGEN_CORS || "http://localhost:5173";
// Cada caso usa su propia IP simulada para que los límites de un caso (o de una ejecución anterior) no afecten a otro.
const red = Math.floor(Math.random() * 256);
let siguienteIp = 1;
const nuevaIp = () => `198.19.${red}.${siguienteIp++}`;
const conIp = (ip, extra = {}) => ({ headers: { "X-Forwarded-For": ip, ...extra }, redirects: 0 });
const conToken = (ip, token, extra = {}) => conIp(ip, { Authorization: `Bearer ${token}`, ...extra });
const json = { "Content-Type": "application/json" };

const CABECERAS = {
  "Strict-Transport-Security": (v) => /max-age=31536000/.test(v ?? ""),
  "X-Content-Type-Options": (v) => v === "nosniff",
  "X-Frame-Options": (v) => v === "DENY",
  "Referrer-Policy": (v) => v === "no-referrer",
  "Content-Security-Policy": (v) => /default-src 'none'/.test(v ?? ""),
  "Cache-Control": (v) => v === "no-store",
  "Cross-Origin-Resource-Policy": (v) => v === "same-origin",
};

function cabecerasDeSeguridad(r, contexto) {
  const controles = Object.fromEntries(
    Object.entries(CABECERAS).map(([nombre, valida]) => [`${contexto}: ${nombre}`, () => valida(r.headers[nombre])]),
  );
  controles[`${contexto}: sin Server ni X-Powered-By`] = () => !r.headers.Server && !r.headers["X-Powered-By"];
  check(r, controles);
}

/** Un error no revela trazas, rutas del servidor ni el ORM. */
function sinFugas(r, contexto) {
  check(r, {
    [`${contexto}: sin traza ni detalles internos`]: (x) =>
      !/(\bat\s+\S+\s+\(|node_modules|prisma|\/app\/dist|stack)/i.test(x.body ?? ""),
  });
}

export default function () {
  group("transporte", () => {
    const r = http.get(`${URL_GATEWAY_HTTP}/salud`, { redirects: 0 });
    check(r, {
      "HTTP redirige a HTTPS (301)": (x) => x.status === 301,
      "la redirección apunta a https": (x) => (x.headers.Location ?? "").startsWith("https://"),
    });
    const s = http.get(`${G}/salud`, conIp(nuevaIp()));
    check(s, {
      "salud por HTTPS (200)": (x) => x.status === 200,
      "TLS 1.2 o superior": (x) => ["tls1.2", "tls1.3"].includes(x.tls_version),
    });
    cabecerasDeSeguridad(s, "200");
  });

  group("superficie expuesta", () => {
    const ip = nuevaIp();
    for (const ruta of ["/", "/dashboard/", "/api/rawdata", "/metrics", "/ping", "/v2/expedientes", "/docs"]) {
      const r = http.get(`${G}${ruta}`, conIp(ip));
      check(r, { [`${ruta} no se publica (404)`]: (x) => x.status === 404 });
    }
    const n = http.get(`${G}/v1/no-existe`, conIp(ip));
    cabecerasDeSeguridad(n, "404 de la API");
    sinFugas(n, "404 de la API");
  });

  group("caracteres codificados y recorrido de rutas", () => {
    const ip = nuevaIp();
    for (const ruta of ["/v1/expedientes/..%2F..%2Fsalud", "/v1/expedientes/%00", "/v1/expedientes/a%5Cb"]) {
      const r = http.get(`${G}${ruta}`, conIp(ip));
      check(r, { [`${ruta} rechazada (400)`]: (x) => x.status === 400 });
    }
    const r = http.get(`${G}/v1/../../etc/passwd`, conIp(ip));
    check(r, { "/v1/../../etc/passwd no sale de las rutas publicadas (404)": (x) => x.status === 404 });
  });

  group("CORS", () => {
    const ip = nuevaIp();
    const preflight = (origen) =>
      http.options(`${G}/v1/expedientes`, null, {
        headers: {
          "X-Forwarded-For": ip,
          Origin: origen,
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "authorization,content-type,idempotency-key",
        },
      });
    const permitido = preflight(ORIGEN_PERMITIDO);
    check(permitido, {
      "preflight del origen de la plataforma autorizado": (x) =>
        x.headers["Access-Control-Allow-Origin"] === ORIGEN_PERMITIDO,
      "preflight permite Idempotency-Key": (x) =>
        /idempotency-key/i.test(x.headers["Access-Control-Allow-Headers"] ?? ""),
    });
    const ajeno = preflight("https://sitio-malicioso.example");
    check(ajeno, {
      "origen ajeno sin Access-Control-Allow-Origin": (x) => !x.headers["Access-Control-Allow-Origin"],
    });
  });

  group("tamaño del cuerpo", () => {
    const ip = nuevaIp();
    const token = tokenUsuario(uuid(), "ARRENDADOR");
    const grande = JSON.stringify({ externalPropertyId: "x".repeat(2 * 1024 * 1024) });
    const r = http.post(`${G}/v1/expedientes`, grande, conToken(ip, token, { ...json, "Idempotency-Key": uuid() }));
    check(r, { "JSON de 2 MiB rechazado por el gateway (413)": (x) => x.status === 413 });

    const exp = crearExpediente(token, ip);
    const archivo = pdfSintetico(17 * 1024);
    const s = subirDocumento(token, ip, exp.json("id"), archivo);
    check(s, { "archivo de 17 MiB rechazado por el gateway (413)": (x) => x.status === 413 });
  });

  group("autenticación", () => {
    const ip = nuevaIp();
    const ruta = `${G}/v1/expedientes/${uuid()}`;
    const ahora = Math.floor(Date.now() / 1000);
    const casos = {
      "sin token": null,
      "token mal formado": "no-es-un-jwt",
      "firma con otro secreto": firmarJwt({ sub: uuid(), gobernanza_role: "ADMIN" }, "secreto-del-atacante"),
      "alg none": `${firmarJwt({ sub: uuid(), gobernanza_role: "ADMIN" }, undefined, { alg: "none", typ: "JWT" }).split(".").slice(0, 2).join(".")}.`,
      vencido: firmarJwt({ sub: uuid(), gobernanza_role: "ADMIN", iat: ahora - 7200, exp: ahora - 3600 }),
      "otro emisor": firmarJwt({ sub: uuid(), gobernanza_role: "ADMIN", iss: "https://otro.supabase.co/auth/v1" }),
      "otra audiencia": firmarJwt({ sub: uuid(), gobernanza_role: "ADMIN", aud: "anon" }),
    };
    for (const [caso, token] of Object.entries(casos)) {
      const r = http.get(ruta, token ? conToken(ip, token) : conIp(ip));
      check(r, {
        [`${caso}: 401`]: (x) => x.status === 401,
        [`${caso}: problema RFC 9457`]: (x) => (x.headers["Content-Type"] ?? "").startsWith("application/problem+json"),
      });
      sinFugas(r, caso);
    }
  });

  group("autorización", () => {
    const ip = nuevaIp();
    const duenoId = uuid();
    const dueno = tokenUsuario(duenoId, "ARRENDADOR");
    const exp = crearExpediente(dueno, ip);
    const id = exp.json("id");

    const ajeno = tokenUsuario(uuid(), "ARRENDADOR");
    check(obtenerExpediente(ajeno, ip, id), {
      "otro arrendador no lee el expediente (IDOR, 403)": (x) => x.status === 403,
    });
    check(agregarParte(ajeno, ip, id, uuid()), {
      "otro arrendador no invita partes (403)": (x) => x.status === 403,
    });
    const arrendatario = tokenUsuario(uuid(), "ARRENDATARIO");
    check(crearExpediente(arrendatario, ip), {
      "un arrendatario no crea expedientes (403)": (x) => x.status === 403,
    });
    const sinRol = tokenUsuario(uuid(), "SUPERUSUARIO");
    check(crearExpediente(sinRol, ip), { "un rol desconocido no crea expedientes (403)": (x) => x.status === 403 });
    const subida = subirDocumento(ajeno, ip, id, pdfSintetico(10));
    check(subida, { "quien no es parte no sube documentos (403)": (x) => x.status === 403 });
    const auditoria = http.get(`${G}/v1/auditoria`, conToken(ip, dueno));
    check(auditoria, {
      "un arrendador solo ve sus propias acciones en la bitácora": (x) =>
        x.status === 200 && x.json("items").every((e) => e.actor === `usuario:${duenoId}`),
    });
  });

  group("validación de entradas", () => {
    const ip = nuevaIp();
    const token = tokenUsuario(uuid(), "ARRENDADOR");
    const inyeccion = http.post(
      `${G}/v1/expedientes`,
      JSON.stringify({ externalPropertyId: "x' OR '1'='1'; DROP TABLE gobernanza.expediente; --" }),
      conToken(ip, token, { ...json, "Idempotency-Key": uuid() }),
    );
    check(inyeccion, {
      "texto con SQL se guarda como dato (201)": (x) =>
        x.status === 201 && x.json("externalPropertyId").includes("DROP TABLE"),
    });
    const extra = http.post(
      `${G}/v1/expedientes`,
      JSON.stringify({ externalPropertyId: "inmueble", estado: "CERRADO", creadoPor: "servicio:admin" }),
      conToken(ip, token, { ...json, "Idempotency-Key": uuid() }),
    );
    check(extra, { "campos de estado ajenos al contrato no se aceptan": (x) => x.status === 400 || x.json("estado") === "ABIERTO" });
    const invalido = http.get(`${G}/v1/verificar/no-es-una-huella`, conIp(ip));
    check(invalido, { "huella con formato inválido (400)": (x) => x.status === 400 });
    sinFugas(invalido, "400 de validación");
    const exe = subirDocumento(token, ip, inyeccion.json("id"), "MZ\x90\x00 ejecutable disfrazado de PDF");
    check(exe, { "un ejecutable con extensión .pdf se rechaza (415)": (x) => x.status === 415 });
    const sinClave = http.post(`${G}/v1/expedientes`, JSON.stringify({ externalPropertyId: "x" }), conToken(ip, token, json));
    check(sinClave, { "POST sin Idempotency-Key rechazado (400)": (x) => x.status === 400 });
  });

  group("límite de peticiones", () => {
    // OAuth: ráfaga de 5 y 10 por minuto. Las peticiones que pasan reciben 401 (credenciales falsas).
    const ip = nuevaIp();
    const codigos = [];
    for (let i = 0; i < 12; i++) {
      const r = http.post(
        `${G}/v1/oauth/token`,
        { grant_type: "client_credentials", client_id: "plataforma-pruebas", client_secret: `adivinanza-${i}` },
        conIp(ip),
      );
      codigos.push(r.status);
      if (r.status === 429) {
        check(r, { "429 del gateway informa Retry-After": (x) => Number(x.headers["Retry-After"]) > 0 });
      }
    }
    check(codigos, {
      "OAuth: las primeras peticiones llegan a la API (401)": (c) => c.slice(0, 5).every((x) => x === 401),
      "OAuth: la adivinación de secretos se corta con 429": (c) => c.filter((x) => x === 429).length >= 5,
    });

    // Rutas públicas: 10 por segundo con ráfaga de 20. En una ráfaga de 60, al menos la mitad recibe 429.
    const ipPublica = nuevaIp();
    const lote = http.batch(
      Array.from({ length: 60 }, () => ["GET", `${G}/salud`, null, conIp(ipPublica)]),
    );
    const limitadas = lote.filter((r) => r.status === 429).length;
    check(limitadas, { "ruta pública: ráfaga de 60 limitada (≥ 30 respuestas 429)": (n) => n >= 30 });
    check(http.get(`${G}/salud`, conIp(nuevaIp())), {
      "otro cliente no se ve afectado (200)": (x) => x.status === 200,
    });
  });
}

export function handleSummary(datos) {
  const resumen = salidas("seguridad-gateway", "Pruebas de seguridad del gateway", datos, {
    Nota: "las respuestas 4xx son el resultado esperado de casi todos los casos; el umbral es que se cumplan los controles",
  });
  const fallidos = [];
  const recorrer = (g) => {
    for (const c of g.checks ?? []) if (c.fails > 0) fallidos.push(`- ${g.name || "raíz"}: ${c.name}`);
    for (const h of g.groups ?? []) recorrer(h);
  };
  recorrer(datos.root_group);
  const total = datos.metrics.checks?.values;
  const linea = `\nControles: ${total?.passes ?? 0} cumplen, ${total?.fails ?? 0} no cumplen\n${fallidos.join("\n")}\n`;
  resumen.stdout += linea;
  return resumen;
}
