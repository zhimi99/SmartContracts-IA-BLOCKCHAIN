import { createHash } from "node:crypto";
import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { NoAutenticado } from "../../../src/domain/errores.js";
import { ErrorOauth, ServicioTokens } from "../../../src/infrastructure/auth/tokens.js";

const SECRETO_SUPABASE = new TextEncoder().encode("secreto-hs256-heredado-de-supabase-0123456789");
const EMISOR = "https://proyecto.supabase.co/auth/v1";

const tokens = new ServicioTokens({
  claveSupabase: SECRETO_SUPABASE,
  emisorSupabase: EMISOR,
  audienciaSupabase: "authenticated",
  secretoServicio: new TextEncoder().encode("s".repeat(32)),
  emisorServicio: "gobernanza-api",
  cuentas: [
    {
      clienteId: "plataforma",
      secretoSha256: createHash("sha256").update("secreto").digest("hex"),
      scopes: ["expedientes:write", "webhooks:write"],
    },
  ],
  vigenciaSegundos: 60,
});

function jwtSupabase(claims: Record<string, unknown>, sub: string | null = "usuario-1") {
  const jwt = new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(EMISOR)
    .setAudience("authenticated")
    .setExpirationTime("5m");
  return (sub ? jwt.setSubject(sub) : jwt).sign(SECRETO_SUPABASE);
}

describe("tokens de usuario de Supabase", () => {
  it("lee el rol en la raíz o en app_metadata, y el segundo factor", async () => {
    expect(await tokens.verificar(await jwtSupabase({ gobernanza_role: "auditor", aal: "aal2" }))).toEqual({
      tipo: "usuario",
      id: "usuario-1",
      rol: "AUDITOR",
      mfa: true,
    });
    expect(
      await tokens.verificar(await jwtSupabase({ app_metadata: { gobernanza_role: "ADMIN" } })),
    ).toMatchObject({
      rol: "ADMIN",
      mfa: false,
    });
  });

  it("trata un rol desconocido como usuario sin rol", async () => {
    expect(await tokens.verificar(await jwtSupabase({ gobernanza_role: "SUPERUSUARIO" }))).toMatchObject({
      rol: null,
    });
    expect(await tokens.verificar(await jwtSupabase({ gobernanza_role: 7 }))).toMatchObject({ rol: null });
  });

  it("rechaza tokens sin sujeto, mal formados o firmados con otra clave", async () => {
    await expect(tokens.verificar(await jwtSupabase({}, null))).rejects.toThrow(/no identifica/);
    await expect(tokens.verificar("a.b")).rejects.toThrow(NoAutenticado);
    const ajeno = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer(EMISOR)
      .setAudience("authenticated")
      .setSubject("x")
      .sign(new TextEncoder().encode("otra-clave-con-longitud-suficiente-1234567"));
    await expect(tokens.verificar(ajeno)).rejects.toThrow(/Token inválido/);
  });
});

describe("tokens de cuentas de servicio (client credentials)", () => {
  it("emite con todos los scopes de la cuenta o los pedidos, y los verifica", async () => {
    const todos = await tokens.emitir("plataforma", "secreto");
    expect(todos).toMatchObject({
      token_type: "Bearer",
      expires_in: 60,
      scope: "expedientes:write webhooks:write",
    });
    expect(await tokens.verificar(todos.access_token)).toEqual({
      tipo: "servicio",
      id: "plataforma",
      scopes: ["expedientes:write", "webhooks:write"],
    });
    const uno = await tokens.emitir("plataforma", "secreto", "webhooks:write");
    expect(await tokens.verificar(uno.access_token)).toMatchObject({ scopes: ["webhooks:write"] });
  });

  it("responde los errores de RFC 6749", async () => {
    await expect(tokens.emitir("desconocido", "secreto")).rejects.toMatchObject({ codigo: "invalid_client" });
    await expect(tokens.emitir("plataforma", "otro")).rejects.toBeInstanceOf(ErrorOauth);
    await expect(tokens.emitir("plataforma", "secreto", "admin")).rejects.toMatchObject({
      codigo: "invalid_scope",
    });
  });

  it("rechaza el token de una cuenta que ya no está configurada", async () => {
    const otra = new ServicioTokens({
      claveSupabase: SECRETO_SUPABASE,
      emisorSupabase: EMISOR,
      audienciaSupabase: "authenticated",
      secretoServicio: new TextEncoder().encode("s".repeat(32)),
      emisorServicio: "gobernanza-api",
      cuentas: [],
    });
    const { access_token } = await tokens.emitir("plataforma", "secreto");
    await expect(otra.verificar(access_token)).rejects.toThrow(/desconocida/);
    expect(
      () =>
        new ServicioTokens({
          claveSupabase: SECRETO_SUPABASE,
          emisorSupabase: EMISOR,
          audienciaSupabase: "authenticated",
          secretoServicio: new Uint8Array(8),
          emisorServicio: "gobernanza-api",
          cuentas: [],
        }),
    ).toThrow(/muy corto/);
  });
});
