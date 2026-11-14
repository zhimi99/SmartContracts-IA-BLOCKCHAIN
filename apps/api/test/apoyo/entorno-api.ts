import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Redis } from "ioredis";
import { pino } from "pino";
import { expect, inject } from "vitest";
import { leerConfiguracion } from "../../src/config.js";
import { type Api, crearApi } from "../../src/contenedor.js";
import type { Hex } from "../../src/domain/modelos.js";
import { CustodiaHkdf } from "../../src/infrastructure/custodia/custodia-hkdf.js";
import { validarRespuesta } from "../../src/infrastructure/http/contrato.js";
import { IdpSimulado, TOKEN_IDP } from "./idp-simulado.js";
import { OraculoSimulado } from "./oraculo-simulado.js";
import { ReceptorWebhooks } from "./receptor-webhooks.js";
import { SupabaseSimulado } from "./supabase-simulado.js";

export const CHAIN_ID = 31_337;
/** Proxy del `LeaseManager` simulado: dominio EIP-712 de las firmas de las partes. */
export const LEASE_MANAGER: Hex = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
export const PLATAFORMA = { clienteId: "plataforma-bemani", secreto: "secreto-de-la-plataforma-de-pruebas" };
export const SOLO_LECTURA = { clienteId: "tablero-solo-lectura", secreto: "secreto-del-tablero-de-pruebas" };

export interface Peticion {
  readonly metodo: "GET" | "POST";
  readonly ruta: string;
  readonly token?: string;
  readonly cuerpo?: unknown;
  /** `Idempotency-Key`; por omisión, una nueva en cada `POST`. Con `null` no se envía. */
  readonly clave?: string | null;
  /** Archivo y campos de `multipart/form-data`. */
  readonly formulario?: { readonly campos: Record<string, string>; readonly archivo?: Uint8Array };
  readonly cabeceras?: Record<string, string>;
  /** `operationId`: la respuesta se valida contra el contrato para su código de estado. */
  readonly operacion?: string;
}

export interface Respuesta<T = Record<string, unknown>> {
  readonly codigo: number;
  readonly cuerpo: T;
  readonly cabeceras: Record<string, string | string[] | number | undefined>;
}

/**
 * La API completa sobre PostgreSQL y Redis reales, con el IDP, Supabase Auth, el oráculo y la plataforma
 * simulados. Cada respuesta se valida contra `openapi.yaml`.
 */
export class EntornoApi {
  /** Direcciones custodiadas que el oráculo simulado acepta como administradores. */
  readonly administradores: Hex[] = [];

  private constructor(
    readonly api: Api,
    readonly supabase: SupabaseSimulado,
    readonly idp: IdpSimulado,
    readonly receptor: ReceptorWebhooks,
    readonly oraculo: OraculoSimulado,
    readonly custodia: CustodiaHkdf,
    private readonly redis: Redis,
    private readonly directorio: string,
  ) {}

  static async iniciar(ajustes: Record<string, string> = {}): Promise<EntornoApi> {
    const [supabase, idp, receptor] = await Promise.all([
      SupabaseSimulado.iniciar(),
      IdpSimulado.iniciar(CHAIN_ID),
      ReceptorWebhooks.iniciar(),
    ]);
    const directorio = await mkdtemp(join(tmpdir(), "gobernanza-almacen-"));
    const semilla = randomBytes(32).toString("hex");
    const config = leerConfiguracion({
      DATABASE_URL: inject("databaseUrl"),
      REDIS_URL: inject("redisUrl"),
      CHAIN_ID: String(CHAIN_ID),
      SUPABASE_JWKS_URL: supabase.jwksUrl,
      SUPABASE_JWT_ISSUER: supabase.emisor,
      API_SECRETO_TOKENS: randomBytes(32).toString("base64url"),
      API_CUENTAS_SERVICIO: JSON.stringify([
        { ...cuenta(PLATAFORMA), scopes: ["expedientes:write", "webhooks:write"] },
        { ...cuenta(SOLO_LECTURA), scopes: [] },
      ]),
      API_CLAVE_MAESTRA: randomBytes(32).toString("hex"),
      API_SEMILLA_CUSTODIA: semilla,
      API_ALMACEN: "disco",
      API_ALMACEN_DIRECTORIO: directorio,
      IDP_URL: idp.url,
      IDP_TOKEN_SERVICIO: TOKEN_IDP,
      API_WEBHOOKS_HTTP: "true",
      API_LEASE_MANAGER: LEASE_MANAGER,
      API_EXPLORADOR_URL: "http://explorador.local/",
      API_VIGILANCIA_MORA_S: "0",
      ...ajustes,
    });
    const api = await crearApi(config, { registro: pino({ level: "silent" }) });
    await api.iniciar();
    const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: null });
    const entorno: EntornoApi = new EntornoApi(
      api,
      supabase,
      idp,
      receptor,
      new OraculoSimulado(redis, CHAIN_ID, () => entorno.administradores, LEASE_MANAGER),
      new CustodiaHkdf(Buffer.from(semilla, "hex"), CHAIN_ID),
      redis,
      directorio,
    );
    return entorno;
  }

  /** Un administrador autorizado en el oráculo (su cuenta custodiada está en ORACULO_ADMINISTRADORES). */
  async administrador(opciones: { mfa?: boolean } = {}) {
    const admin = await this.supabase.usuario("ADMIN", opciones);
    this.administradores.push(this.custodia.direccion(admin.id));
    return admin;
  }

  async llamar<T = Record<string, unknown>>(p: Peticion): Promise<Respuesta<T>> {
    const cabeceras: Record<string, string> = { ...p.cabeceras };
    if (p.token) cabeceras.authorization = `Bearer ${p.token}`;
    if (p.metodo === "POST" && p.clave !== null) cabeceras["idempotency-key"] = p.clave ?? randomUUID();
    let payload: string | Buffer | undefined;
    if (p.formulario) {
      const limite = `----gobernanza${randomBytes(8).toString("hex")}`;
      cabeceras["content-type"] = `multipart/form-data; boundary=${limite}`;
      payload = multipart(limite, p.formulario.campos, p.formulario.archivo);
    } else if (p.cuerpo !== undefined) {
      cabeceras["content-type"] ??= "application/json";
      payload = typeof p.cuerpo === "string" ? p.cuerpo : JSON.stringify(p.cuerpo);
    }
    const r = await this.api.http.inject({
      method: p.metodo,
      url: p.ruta,
      headers: cabeceras,
      ...(payload === undefined ? {} : { payload }),
    });
    const cuerpo = (r.body ? JSON.parse(r.body) : undefined) as T;
    if (p.operacion) {
      const { errores } = validarRespuesta(p.operacion, r.statusCode, cuerpo);
      expect(errores, `${p.operacion} ${r.statusCode}: ${r.body}`).toEqual([]);
    }
    return { codigo: r.statusCode, cuerpo, cabeceras: r.headers };
  }

  /** GET de una respuesta binaria, como el archivo de un documento: el cuerpo no es JSON. */
  async descargar(
    ruta: string,
    token: string,
  ): Promise<{ codigo: number; datos: Buffer; cabeceras: Record<string, unknown> }> {
    const r = await this.api.http.inject({
      method: "GET",
      url: ruta,
      headers: { authorization: `Bearer ${token}` },
    });
    return { codigo: r.statusCode, datos: r.rawPayload, cabeceras: r.headers };
  }

  async cerrar(): Promise<void> {
    await this.oraculo.cerrar();
    await this.api.detener();
    this.redis.disconnect();
    await Promise.all([this.supabase.cerrar(), this.idp.cerrar(), this.receptor.cerrar()]);
    await rm(this.directorio, { recursive: true, force: true });
  }
}

function cuenta({ clienteId, secreto }: { clienteId: string; secreto: string }) {
  return { clienteId, secretoSha256: createHash("sha256").update(secreto).digest("hex") };
}

function multipart(limite: string, campos: Record<string, string>, archivo?: Uint8Array): Buffer {
  const partes: Buffer[] = [];
  for (const [nombre, valor] of Object.entries(campos)) {
    partes.push(
      Buffer.from(`--${limite}\r\nContent-Disposition: form-data; name="${nombre}"\r\n\r\n${valor}\r\n`),
    );
  }
  if (archivo) {
    partes.push(
      Buffer.from(
        `--${limite}\r\nContent-Disposition: form-data; name="archivo"; filename="documento"\r\n` +
          "Content-Type: application/octet-stream\r\n\r\n",
      ),
      Buffer.from(archivo),
      Buffer.from("\r\n"),
    );
  }
  partes.push(Buffer.from(`--${limite}--\r\n`));
  return Buffer.concat(partes);
}

/** PDF mínimo con una marca para el IDP simulado; contenido único en cada llamada. */
export function pdf(marca = ""): Buffer {
  return Buffer.from(`%PDF-1.7\n% ${marca} ${randomUUID()}\n%%EOF\n`, "latin1");
}
