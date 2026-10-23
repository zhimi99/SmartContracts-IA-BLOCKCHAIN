import { describe, expect, it } from "vitest";
import { credencialesDeCliente, ErrorOauth } from "../src/index.js";

function emisor(respuestas: Response[]) {
  const peticiones: { url: string; init: RequestInit }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    peticiones.push({ url, init });
    const respuesta = respuestas.shift();
    if (!respuesta) throw new Error("sin más respuestas");
    return respuesta;
  }) as typeof globalThis.fetch;
  return { fetch, peticiones };
}

const token = (valor: string, expiraEn = 900) =>
  new Response(
    JSON.stringify({ access_token: valor, token_type: "Bearer", expires_in: expiraEn, scope: "" }),
  );

describe("credenciales de cuenta de servicio", () => {
  it("pide el token con Basic y lo reutiliza hasta poco antes de vencer", async () => {
    let reloj = 1_000_000;
    const { fetch, peticiones } = emisor([token("t-1"), token("t-2")]);
    const proveedor = credencialesDeCliente({
      baseUrl: "https://api.example.com/",
      clienteId: "plataforma",
      secreto: "s3creto con espacio&",
      scopes: ["expedientes:write", "webhooks:write"],
      fetch,
      ahora: () => reloj,
    });
    expect(await proveedor()).toBe("t-1");
    reloj += 839_000;
    expect(await proveedor()).toBe("t-1");
    reloj += 1_000;
    expect(await proveedor()).toBe("t-2");

    expect(peticiones).toHaveLength(2);
    const [{ url, init }] = peticiones as [{ url: string; init: RequestInit }];
    expect(url).toBe("https://api.example.com/v1/oauth/token");
    expect(init.method).toBe("POST");
    const cabeceras = init.headers as Record<string, string>;
    expect(atob((cabeceras.Authorization ?? "").replace("Basic ", ""))).toBe(
      "plataforma:s3creto+con+espacio%26",
    );
    expect(String(init.body)).toBe(
      "grant_type=client_credentials&scope=expedientes%3Awrite+webhooks%3Awrite",
    );
  });

  it("comparte la petición en curso entre llamadas simultáneas", async () => {
    const { fetch, peticiones } = emisor([token("t-1")]);
    const proveedor = credencialesDeCliente({
      baseUrl: "https://api.example.com",
      clienteId: "a",
      secreto: "b",
      fetch,
    });
    expect(await Promise.all([proveedor(), proveedor(), proveedor()])).toEqual(["t-1", "t-1", "t-1"]);
    expect(peticiones).toHaveLength(1);
    expect(String(peticiones[0]?.init.body)).toBe("grant_type=client_credentials");
  });

  it("lanza ErrorOauth con el código de RFC 6749 y permite reintentar", async () => {
    const { fetch } = emisor([
      new Response(JSON.stringify({ error: "invalid_client", error_description: "Credenciales inválidas" }), {
        status: 401,
      }),
      new Response("<html>", { status: 502 }),
      token("t-1"),
    ]);
    const proveedor = credencialesDeCliente({
      baseUrl: "https://api.example.com",
      clienteId: "a",
      secreto: "b",
      fetch,
    });
    await expect(proveedor()).rejects.toMatchObject({
      name: "ErrorOauth",
      status: 401,
      codigo: "invalid_client",
      message: "invalid_client: Credenciales inválidas",
    });
    const sinCuerpo = await proveedor().catch((e: unknown) => e);
    expect(sinCuerpo).toBeInstanceOf(ErrorOauth);
    expect(sinCuerpo).toMatchObject({ codigo: "http_502", message: "http_502" });
    expect(await proveedor()).toBe("t-1");
  });
});
