// Utilidades comunes de las pruebas k6: destino, tokens, IP simulada del cliente y operaciones de la API.
import { check } from "k6";
import crypto from "k6/crypto";
import encoding from "k6/encoding";
import http from "k6/http";
import { Counter } from "k6/metrics";

const ENV = __ENV;

/** `gateway` (por omisión) mide la pila completa; `directo` mide la API sin el gateway, para comparar. */
export const OBJETIVO = ENV.PRUEBAS_OBJETIVO || "gateway";
export const URL_GATEWAY = ENV.PRUEBAS_GATEWAY_URL || "https://localhost:8443";
export const URL_GATEWAY_HTTP = ENV.PRUEBAS_GATEWAY_HTTP_URL || "http://localhost:8080";
export const URL_API = ENV.PRUEBAS_API_URL || "http://localhost:3000";
export const BASE = OBJETIVO === "directo" ? URL_API : URL_GATEWAY;

const SECRETO_SUPABASE = requerida("SUPABASE_JWT_SECRET");
const EMISOR_SUPABASE = ENV.SUPABASE_JWT_ISSUER || "https://pruebas.supabase.local/auth/v1";
const AUDIENCIA_SUPABASE = ENV.SUPABASE_JWT_AUDIENCE || "authenticated";

function requerida(nombre) {
  const valor = ENV[nombre];
  if (!valor) throw new Error(`Falta la variable ${nombre} (pruebas/preparar-entorno.sh)`);
  return valor;
}

const b64url = (texto) => encoding.b64encode(texto, "rawurl");

/** JWT HS256 como los de un proyecto de Supabase con secreto heredado (ADR 0004). */
export function firmarJwt(carga, secreto = SECRETO_SUPABASE, cabecera = { alg: "HS256", typ: "JWT" }) {
  const ahora = Math.floor(Date.now() / 1000);
  const cuerpo = {
    iss: EMISOR_SUPABASE,
    aud: AUDIENCIA_SUPABASE,
    iat: ahora,
    exp: ahora + 3600,
    ...carga,
  };
  const sinFirma = `${b64url(JSON.stringify(cabecera))}.${b64url(JSON.stringify(cuerpo))}`;
  const firma = crypto.hmac("sha256", secreto, sinFirma, "base64rawurl");
  return `${sinFirma}.${firma}`;
}

/** Token de un usuario de la plataforma con su rol de gobernanza. */
export function tokenUsuario(id, rol) {
  return firmarJwt({ sub: id, gobernanza_role: rol, role: "authenticated" });
}

export function uuid() {
  const b = new Uint8Array(crypto.randomBytes(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * IP del cliente simulado (rango de pruebas 198.18.0.0/15, RFC 2544): una por VU. El gateway de las pruebas confía
 * en X-Forwarded-For del generador de carga como lo haría detrás de un balanceador (GATEWAY_PROFUNDIDAD_IP=1).
 */
export function ipCliente(vu) {
  return `198.18.${(vu >> 8) & 0xff}.${vu & 0xff}`;
}

export function cabeceras(token, ip, extra = {}) {
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(ip ? { "X-Forwarded-For": ip } : {}),
    ...extra,
  };
}

/** Parámetros de una petición con el nombre de la operación del contrato como etiqueta de las métricas. */
export function opciones(operacion, token, ip, extra = {}, esperados = [200, 201, 202]) {
  return {
    headers: cabeceras(token, ip, extra),
    tags: { operacion, name: operacion },
    responseCallback: http.expectedStatuses(...esperados),
  };
}

const json = { "Content-Type": "application/json" };
const clave = () => ({ "Idempotency-Key": uuid() });

export function crearExpediente(token, ip) {
  return contar(http.post(
    `${BASE}/v1/expedientes`,
    JSON.stringify({ externalPropertyId: `inmueble-${uuid()}` }),
    opciones("crearExpediente", token, ip, { ...json, ...clave() }),
  ));
}

export function agregarParte(token, ip, expedienteId, externalUserId) {
  return contar(http.post(
    `${BASE}/v1/expedientes/${expedienteId}/partes`,
    JSON.stringify({
      externalUserId,
      rol: "ARRENDATARIO",
      nombreDeclarado: "Persona Sintética De Prueba",
      identificacionDeclarada: "1710034065",
    }),
    opciones("agregarParte", token, ip, { ...json, ...clave() }),
  ));
}

/** PDF sintético del tamaño pedido: solo la firma de bytes importa a la API (el IDP queda fuera de la pila). */
export function pdfSintetico(kib) {
  const relleno = "0".repeat(Math.max(0, kib * 1024 - 64));
  return `%PDF-1.7\n% documento sintetico de pruebas de carga\n${relleno}\n%%EOF\n`;
}

export function subirDocumento(token, ip, expedienteId, archivo, tipo = "CEDULA") {
  return contar(http.post(
    `${BASE}/v1/expedientes/${expedienteId}/documentos`,
    { tipo, archivo: http.file(archivo, "documento.pdf", "application/pdf") },
    opciones("subirDocumento", token, ip, clave()),
  ));
}

export function obtenerExpediente(token, ip, expedienteId) {
  return contar(http.get(`${BASE}/v1/expedientes/${expedienteId}`, opciones("obtenerExpediente", token, ip)));
}

export function verificarDocumento(ip) {
  const huella = `0x${crypto.sha256(uuid(), "hex")}`;
  return contar(http.get(`${BASE}/v1/verificar/${huella}`, opciones("verificarDocumento", null, ip)));
}

export function salud(ip) {
  return contar(http.get(`${BASE}/salud`, opciones("obtenerSalud", null, ip)));
}

export function comprobar(respuesta, codigo, descripcion) {
  return check(respuesta, { [descripcion]: (r) => r.status === codigo });
}

const CODIGOS = [200, 201, 202, 400, 401, 403, 404, 409, 413, 422, 429, 500, 502, 503, 504];
const contadores = Object.fromEntries(CODIGOS.map((c) => [c, new Counter(`respuestas_${c}`)]));
const otros = new Counter("respuestas_otras");

/** Cuenta la respuesta por código de estado; el resumen las muestra en una tabla. */
export function contar(respuesta) {
  (contadores[respuesta.status] ?? otros).add(1);
  return respuesta;
}
