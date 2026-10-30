import { describe, expect, expectTypeOf, it } from "vitest";
import { type Contrato, crearCliente, ErrorApi, exigir, nuevaClaveIdempotencia } from "../src/index.js";

const CONTRATO_ID = "5c2e8a10-7b3d-4f6a-9e1c-2d4b6f8a0c35";

/** `fetch` que guarda cada petición y responde lo indicado. */
function servidor(responder: (peticion: Request) => Response) {
  const peticiones: Request[] = [];
  const fetch = async (peticion: Request) => {
    peticiones.push(peticion);
    return responder(peticion);
  };
  return { fetch, peticiones };
}

const json = (cuerpo: unknown, status = 200, tipo = "application/json") =>
  new Response(JSON.stringify(cuerpo), { status, headers: { "Content-Type": tipo } });

describe("cliente de la API", () => {
  it("envía el token Bearer y devuelve el dato tipado", async () => {
    const { fetch, peticiones } = servidor(() => json({ id: CONTRATO_ID, estado: "ACTIVO" }));
    const api = crearCliente({ baseUrl: "https://api.example.com/", token: "jwt-usuario", fetch });
    const contrato = await exigir(
      api.GET("/v1/contratos/{contratoId}", { params: { path: { contratoId: CONTRATO_ID } } }),
    );
    expectTypeOf(contrato).toEqualTypeOf<Contrato>();
    expect(contrato.estado).toBe("ACTIVO");
    expect(peticiones[0]?.url).toBe(`https://api.example.com/v1/contratos/${CONTRATO_ID}`);
    expect(peticiones[0]?.headers.get("Authorization")).toBe("Bearer jwt-usuario");
  });

  it("pide el token en cada petición y respeta la cabecera Idempotency-Key", async () => {
    const { fetch, peticiones } = servidor(() => json({ id: "pago-1" }, 202));
    let emitidos = 0;
    const api = crearCliente({
      baseUrl: "https://api.example.com",
      token: async () => `token-${++emitidos}`,
      fetch,
      cabeceras: { "X-Plataforma": "bemani" },
    });
    const clave = nuevaClaveIdempotencia();
    for (let i = 0; i < 2; i++) {
      await api.POST("/v1/contratos/{contratoId}/pagos", {
        params: { path: { contratoId: CONTRATO_ID }, header: { "Idempotency-Key": clave } },
        body: { periodo: "2027-01", monto: { monto: "450.00", moneda: "USD" }, fechaPago: "2027-01-05" },
      });
    }
    expect(peticiones.map((p) => p.headers.get("Authorization"))).toEqual([
      "Bearer token-1",
      "Bearer token-2",
    ]);
    expect(peticiones.every((p) => p.headers.get("Idempotency-Key") === clave)).toBe(true);
    expect(peticiones[0]?.headers.get("X-Plataforma")).toBe("bemani");
    expect(clave).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("no envía Bearer a /v1/oauth/token ni reemplaza una autorización explícita", async () => {
    const { fetch, peticiones } = servidor(() =>
      json({ access_token: "t", token_type: "Bearer", expires_in: 900, scope: "" }),
    );
    const api = crearCliente({ baseUrl: "https://api.example.com", token: "jwt", fetch });
    await api.POST("/v1/oauth/token", {
      body: { grant_type: "client_credentials" },
      bodySerializer: (cuerpo) => new URLSearchParams(cuerpo as Record<string, string>),
    });
    await api.GET("/salud", { headers: { Authorization: "Bearer otro" } });
    expect(peticiones[0]?.headers.get("Authorization")).toBeNull();
    expect(peticiones[1]?.headers.get("Authorization")).toBe("Bearer otro");
  });

  it("sin token solo llama a las operaciones públicas", async () => {
    const { fetch, peticiones } = servidor(() => json({ estado: "ok" }));
    const api = crearCliente({ baseUrl: "https://api.example.com", fetch });
    expect(await exigir(api.GET("/salud"))).toEqual({ estado: "ok" });
    expect(peticiones[0]?.headers.get("Authorization")).toBeNull();
  });

  it("convierte los problemas RFC 9457 en ErrorApi", async () => {
    const problema = {
      type: "https://gobernanza.smartuz.net/problemas/solicitud-invalida",
      title: "Solicitud inválida",
      status: 400,
      detail: "La petición no cumple el contrato",
      errores: ["/periodo must match pattern"],
      instance: `/v1/contratos/${CONTRATO_ID}/pagos`,
    };
    const { fetch } = servidor(() => json(problema, 400, "application/problem+json"));
    const api = crearCliente({ baseUrl: "https://api.example.com", token: "jwt", fetch });
    const error = await exigir(
      api.GET("/v1/contratos/{contratoId}", { params: { path: { contratoId: CONTRATO_ID } } }),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ErrorApi);
    expect(error).toMatchObject({
      status: 400,
      tipo: problema.type,
      titulo: "Solicitud inválida",
      detalle: problema.detail,
      errores: problema.errores,
      instancia: problema.instance,
      message: "Solicitud inválida: La petición no cumple el contrato",
    });
  });

  it("describe con el estado HTTP las respuestas de error sin problema", async () => {
    const api = (respuesta: Response) =>
      crearCliente({ baseUrl: "https://api.example.com", fetch: async () => respuesta });
    const vacio = await exigir(
      api(new Response(null, { status: 502, statusText: "Bad Gateway" })).GET("/salud"),
    ).catch((e: unknown) => e as ErrorApi);
    expect(vacio).toMatchObject({ status: 502, titulo: "Bad Gateway", errores: [], message: "Bad Gateway" });
    const texto = await exigir(api(new Response("sin servicio", { status: 503 })).GET("/salud")).catch(
      (e: unknown) => e as ErrorApi,
    );
    expect(texto).toMatchObject({ status: 503, titulo: "HTTP 503", detalle: "sin servicio" });
    expect(texto).toHaveProperty("reintentarEnSegundos", undefined);
  });

  it("informa la espera de Retry-After del límite de peticiones del gateway", async () => {
    const error = (respuesta: Response) =>
      exigir(
        crearCliente({ baseUrl: "https://api.example.com", fetch: async () => respuesta }).GET("/salud"),
      ).then(
        () => expect.fail("la petición debía fallar"),
        (e: unknown) => e as ErrorApi,
      );
    const limitada = await error(
      new Response("Too Many Requests", {
        status: 429,
        statusText: "Too Many Requests",
        headers: { "Content-Type": "text/plain", "Retry-After": "7" },
      }),
    );
    expect(limitada).toMatchObject({ status: 429, detalle: "Too Many Requests", reintentarEnSegundos: 7 });

    const enUnMinuto = new Date(Date.now() + 60_000).toUTCString();
    const fecha = await error(
      new Response(JSON.stringify({ type: "about:blank", title: "Sin servicio", status: 503 }), {
        status: 503,
        headers: { "Content-Type": "application/problem+json", "Retry-After": enUnMinuto },
      }),
    );
    expect(fecha.reintentarEnSegundos).toBeGreaterThan(55);
    expect(fecha.reintentarEnSegundos).toBeLessThanOrEqual(60);

    const invalida = await error(new Response("x", { status: 429, headers: { "Retry-After": "pronto" } }));
    expect(invalida.reintentarEnSegundos).toBeUndefined();
  });
});
