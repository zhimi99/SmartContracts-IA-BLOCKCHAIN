import { createHmac } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DocumentoNoProcesable } from "../../../src/domain/errores.js";
import type { EventoDominio } from "../../../src/domain/modelos.js";
import { AlmacenDisco } from "../../../src/infrastructure/almacen/almacen-disco.js";
import { AlmacenSupabase } from "../../../src/infrastructure/almacen/almacen-supabase.js";
import { ClienteWebhooksHttp, firmarWebhook } from "../../../src/infrastructure/cola/cliente-webhooks.js";
import { ClienteIdp } from "../../../src/infrastructure/idp/cliente-idp.js";

/** `fetch` simulado que registra las peticiones y responde en orden. */
function fetchSimulado(...respuestas: Response[]) {
  const llamadas: Array<{ url: string; init: RequestInit }> = [];
  const http = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    llamadas.push({ url: String(url), init: init ?? {} });
    const respuesta = respuestas.shift();
    if (!respuesta) throw new Error("Sin respuesta preparada");
    return respuesta;
  });
  return { http: http as unknown as typeof fetch, llamadas };
}

const solicitud = {
  tipo: "CEDULA" as const,
  archivo: Buffer.from("%PDF-1.7"),
  mime: "application/pdf",
  sal: `0x${"ab".repeat(32)}` as const,
};

const respuestaIdp = {
  decision: "APROBADO",
  score: 0.95,
  hallazgos: [{ campo: "nombre", severidad: "INFO", mensaje: "ok" }],
  camposExtraidos: { nombre: "X" },
  modelVersion: "modelo/p1",
  docHash: `0x${"AB".repeat(32)}`,
  emitidoEn: "2026-10-23T10:00:00Z",
  firma: `0x${"cd".repeat(65)}`,
  firmante: `0x${"1".repeat(40)}`,
  mensajeFirmado: {
    docHash: `0x${"AB".repeat(32)}`,
    tipo: 1,
    score: 9500,
    modelVersion: `0x${"EF".repeat(32)}`,
    decision: 1,
    emitidoEn: 1_800_000_000,
  },
};

describe("cliente del IDP", () => {
  it("envía el formulario con la sal y los datos declarados, y normaliza la respuesta", async () => {
    const { http, llamadas } = fetchSimulado(Response.json(respuestaIdp));
    const idp = new ClienteIdp("http://idp:8000/", "token", 1_000, http);
    const r = await idp.validar({ ...solicitud, nombreDeclarado: "Ana", identificacionDeclarada: "123" });
    expect(llamadas[0]?.url).toBe("http://idp:8000/v1/validaciones");
    expect(llamadas[0]?.init.headers).toEqual({ authorization: "Bearer token" });
    const formulario = llamadas[0]?.init.body as FormData;
    expect(formulario.get("sal")).toBe(solicitud.sal);
    expect(formulario.get("nombreDeclarado")).toBe("Ana");
    expect(formulario.get("identificacionDeclarada")).toBe("123");
    expect((formulario.get("archivo") as Blob).type).toBe("application/pdf");
    expect(r.docHash).toBe(`0x${"ab".repeat(32)}`);
    expect(r.mensajeFirmado.modelVersion).toBe(`0x${"ef".repeat(32)}`);
    expect(r.emitidoEn).toEqual(new Date("2026-10-23T10:00:00Z"));
    expect(r.hallazgos[0]).not.toHaveProperty("confianza");
  });

  it("distingue documentos no procesables de fallas transitorias", async () => {
    const { http } = fetchSimulado(
      Response.json({ detail: "Formato no soportado" }, { status: 415 }),
      new Response("texto sin JSON", { status: 422 }),
      new Response("caído", { status: 503 }),
      Response.json({ ...respuestaIdp, firma: "0x00" }),
    );
    const idp = new ClienteIdp("http://idp:8000", "token", 1_000, http);
    await expect(idp.validar(solicitud)).rejects.toThrow(new DocumentoNoProcesable("Formato no soportado"));
    await expect(idp.validar(solicitud)).rejects.toThrow(new DocumentoNoProcesable("texto sin JSON"));
    await expect(idp.validar(solicitud)).rejects.toThrow("El IDP respondió 503: caído");
    await expect(idp.validar(solicitud)).rejects.toThrow(/sin el resultado firmado/);
  });
});

describe("cliente de webhooks", () => {
  const evento: EventoDominio = {
    id: "c3a1e2f4-0000-4000-8000-000000000001",
    type: "documento.validado",
    occurredAt: "2026-10-23T10:00:00.000Z",
    data: { expedienteId: "c3a1e2f4-0000-4000-8000-000000000002" },
  };

  it("firma el cuerpo con HMAC-SHA256 y la marca de tiempo", async () => {
    const esperada = createHmac("sha256", "whsec_x").update("1800000000.{}").digest("hex");
    expect(firmarWebhook("whsec_x", "{}", 1_800_000_000)).toBe(`t=1800000000,v1=${esperada}`);
    const { http, llamadas } = fetchSimulado(new Response(null, { status: 410 }));
    const estado = await new ClienteWebhooksHttp(1_000, http).entregar(
      "https://p.example/w",
      evento,
      "whsec_x",
    );
    expect(estado).toBe(410);
    const cabeceras = llamadas[0]?.init.headers as Record<string, string>;
    expect(cabeceras["x-gobernanza-event"]).toBe("documento.validado");
    expect(cabeceras["x-gobernanza-signature"]).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    expect(llamadas[0]?.init.redirect).toBe("manual");
    expect(llamadas[0]?.init.body).toBe(JSON.stringify(evento));
  });
});

describe("almacenes de objetos", () => {
  it("guarda, lee y borra en disco sin salir del directorio raíz", async () => {
    const directorio = await mkdtemp(join(tmpdir(), "almacen-"));
    try {
      const almacen = new AlmacenDisco(directorio);
      await almacen.guardar("expedientes/1/documentos/2", Uint8Array.of(1, 2, 3));
      expect(await almacen.leer("expedientes/1/documentos/2")).toEqual(Buffer.of(1, 2, 3));
      await almacen.borrar("expedientes/1/documentos/2");
      await expect(almacen.leer("expedientes/1/documentos/2")).rejects.toThrow();
      await expect(almacen.guardar("../fuera", Uint8Array.of(1))).rejects.toThrow(/inválida/);
    } finally {
      await rm(directorio, { recursive: true, force: true });
    }
  });

  it("usa la API REST de Supabase Storage con la clave de servicio", async () => {
    const { http, llamadas } = fetchSimulado(
      Response.json({ Key: "ok" }),
      new Response(Uint8Array.of(9, 8)),
      Response.json([]),
      new Response("no encontrado", { status: 404 }),
    );
    const almacen = new AlmacenSupabase("https://proyecto.supabase.co/", "clave", "documentos", http);
    await almacen.guardar("exp/1", Uint8Array.of(1));
    expect(await almacen.leer("exp/1")).toEqual(Uint8Array.of(9, 8));
    await almacen.borrar("exp/1");
    await expect(almacen.leer("exp/2")).rejects.toThrow(
      "Supabase Storage respondió 404 a GET authenticated/documentos/exp/2",
    );

    expect(llamadas.map((l) => `${l.init.method} ${l.url}`)).toEqual([
      "POST https://proyecto.supabase.co/storage/v1/object/documentos/exp/1",
      "GET https://proyecto.supabase.co/storage/v1/object/authenticated/documentos/exp/1",
      "DELETE https://proyecto.supabase.co/storage/v1/object/documentos",
      "GET https://proyecto.supabase.co/storage/v1/object/authenticated/documentos/exp/2",
    ]);
    expect(llamadas[0]?.init.headers).toMatchObject({
      authorization: "Bearer clave",
      apikey: "clave",
      "x-upsert": "true",
    });
    expect(llamadas[2]?.init.body).toBe('{"prefixes":["exp/1"]}');
  });
});
