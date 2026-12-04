import { describe, expect, it } from "vitest";
import { ConfiguracionInvalida, leerConfiguracion } from "../../src/config.js";

const CLAVE = "11".repeat(32);
const BASE = {
  DATABASE_URL: "postgresql://gobernanza@localhost:5432/gobernanza",
  CHAIN_ID: "31337",
  SUPABASE_JWKS_URL: "https://proyecto.supabase.co/auth/v1/.well-known/jwks.json",
  SUPABASE_JWT_ISSUER: "https://proyecto.supabase.co/auth/v1",
  API_SECRETO_TOKENS: "s".repeat(32),
  API_CLAVE_MAESTRA: CLAVE,
  API_SEMILLA_CUSTODIA: `0x${"22".repeat(32)}`,
  IDP_URL: "http://idp:8000",
  IDP_TOKEN_SERVICIO: "token",
};

describe("configuración de la API", () => {
  it("aplica los valores por omisión de .env.example", () => {
    const c = leerConfiguracion(BASE);
    expect(c).toMatchObject({
      puerto: 3000,
      redisUrl: "redis://localhost:6379",
      chainId: 31_337,
      supabase: { jwksUrl: BASE.SUPABASE_JWKS_URL, audiencia: "authenticated" },
      tokensServicio: { emisor: "gobernanza-api", cuentas: [] },
      almacen: { tipo: "disco", directorio: ".almacen" },
      exigirMfaAdmin: false,
      webhooksHttp: false,
      nivelRegistro: "info",
      vigilanciaMoraMs: 3_600_000,
      pagosHabilitados: false,
    });
    expect(c.supabase.jwtSecreto).toBeUndefined();
    expect(c.leaseManager).toBeUndefined();
    expect(c.exploradorUrl).toBeUndefined();
    expect(Buffer.from(c.claveMaestra).toString("hex")).toBe(CLAVE);
    expect(c.semillaCustodia.byteLength).toBe(32);
  });

  it("lee Supabase Storage, el secreto HS256 heredado, las cuentas de servicio y las banderas", () => {
    const cuentas = [{ clienteId: "plataforma", secretoSha256: "ab".repeat(32), scopes: ["webhooks:write"] }];
    const c = leerConfiguracion({
      ...BASE,
      SUPABASE_JWKS_URL: "",
      SUPABASE_JWT_SECRET: "secreto-heredado",
      API_ALMACEN: "supabase",
      SUPABASE_URL: "https://proyecto.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "clave-servicio",
      API_CUENTAS_SERVICIO: JSON.stringify(cuentas),
      API_EXIGIR_MFA_ADMIN: "true",
      API_WEBHOOKS_HTTP: "sí",
      API_PAGOS_HABILITADOS: "true",
    });
    expect(c.supabase).toEqual({
      jwtSecreto: "secreto-heredado",
      emisor: BASE.SUPABASE_JWT_ISSUER,
      audiencia: "authenticated",
    });
    expect(c.almacen).toEqual({
      tipo: "supabase",
      url: "https://proyecto.supabase.co",
      claveServicio: "clave-servicio",
      bucket: "gobernanza-documentos",
    });
    expect(c.tokensServicio.cuentas).toEqual(cuentas);
    expect(c.exigirMfaAdmin).toBe(true);
    expect(c.webhooksHttp).toBe(true);
    expect(c.pagosHabilitados).toBe(true);
  });

  it("lee el LeaseManager, el explorador de bloques y el intervalo de la vigilancia de mora", () => {
    const c = leerConfiguracion({
      ...BASE,
      API_LEASE_MANAGER: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
      API_EXPLORADOR_URL: "https://sepolia.etherscan.io",
      API_VIGILANCIA_MORA_S: "0",
    });
    expect(c.leaseManager).toBe("0x5FbDB2315678afecb367f032d93F642f64180aa3");
    expect(c.exploradorUrl).toBe("https://sepolia.etherscan.io");
    expect(c.vigilanciaMoraMs).toBe(0);
  });

  it("informa todos los errores juntos", () => {
    let error: unknown;
    try {
      leerConfiguracion({
        CHAIN_ID: "cero",
        API_PUERTO: "-1",
        API_SECRETO_TOKENS: "corto",
        API_CLAVE_MAESTRA: "abc",
        API_ALMACEN: "s3",
        API_CUENTAS_SERVICIO: '[{"clienteId": "x", "secretoSha256": "no-hex", "scopes": []}]',
        API_LEASE_MANAGER: "0x1234",
        API_EXPLORADOR_URL: "explorador",
        API_VIGILANCIA_MORA_S: "-5",
      });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ConfiguracionInvalida);
    const mensaje = (error as Error).message;
    for (const esperado of [
      "Falta DATABASE_URL",
      "CHAIN_ID debe ser un entero positivo",
      "API_PUERTO debe ser un entero positivo",
      "Falta SUPABASE_JWKS_URL (o SUPABASE_JWT_SECRET)",
      "API_SECRETO_TOKENS debe tener al menos 32 caracteres",
      "API_CLAVE_MAESTRA debe tener 32 bytes en hex",
      "Falta API_SEMILLA_CUSTODIA",
      "API_ALMACEN debe ser disco o supabase",
      "API_CUENTAS_SERVICIO debe ser una lista JSON",
      "Falta IDP_URL",
      "API_LEASE_MANAGER debe ser una dirección 0x de 20 bytes",
      "API_EXPLORADOR_URL debe ser una URL",
      "API_VIGILANCIA_MORA_S debe ser un entero mayor o igual que 0",
    ]) {
      expect(mensaje).toContain(esperado);
    }
  });

  it("rechaza cuentas de servicio que no son JSON o piden scopes desconocidos", () => {
    for (const valor of [
      "no-json",
      '{"clienteId": "x"}',
      `[{"clienteId": "x", "secretoSha256": "${"ab".repeat(32)}", "scopes": ["admin"]}]`,
    ]) {
      expect(() => leerConfiguracion({ ...BASE, API_CUENTAS_SERVICIO: valor })).toThrow(
        /API_CUENTAS_SERVICIO/,
      );
    }
  });
});
