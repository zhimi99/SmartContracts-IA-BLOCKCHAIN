import { describe, expect, it } from "vitest";
import { ConfiguracionInvalida, leerConfiguracion } from "../../src/config.js";

const valida = {
  ORACULO_RPC_URL: "http://127.0.0.1:8545",
  ORACULO_CHAIN_ID: "1337",
  ORACULO_EAS: `0x${"a".repeat(40)}`,
  ORACULO_ESQUEMA_DOCUMENTO: `0x${"b".repeat(64)}`,
  ORACULO_LEASE_MANAGER: `0x${"1".repeat(40)}`,
  ORACULO_CLAVE_PRIVADA: `0x${"c".repeat(64)}`,
  ORACULO_FIRMANTES_IDP: `0x${"d".repeat(40)}, 0x${"e".repeat(40)}`,
  DATABASE_URL: "postgresql://gobernanza:gobernanza@localhost:5432/gobernanza",
};

describe("leerConfiguracion", () => {
  it("lee las variables y aplica los valores por defecto", () => {
    const config = leerConfiguracion(valida);
    expect(config).toMatchObject({
      chainId: 1337,
      leaseManager: `0x${"1".repeat(40)}`,
      firmantesIdp: [`0x${"d".repeat(40)}`, `0x${"e".repeat(40)}`],
      administradores: [],
      antiguedadMaximaSegundos: 86_400,
      plazoRevisionSegundos: 30 * 86_400,
      toleranciaFuturoSegundos: 120,
      esperaConfirmacionMs: 30_000,
      vigenciaDias: {},
      redisUrl: "redis://localhost:6379",
      puerto: 8081,
    });
  });

  it("lee la vigencia por tipo como JSON", () => {
    expect(leerConfiguracion({ ...valida, ORACULO_VIGENCIA_DIAS: '{"3": 30}' }).vigenciaDias).toEqual({
      3: 30,
    });
  });

  it("lee los administradores que pueden decidir revisiones y revocar", () => {
    const config = leerConfiguracion({ ...valida, ORACULO_ADMINISTRADORES: `0x${"f".repeat(40)}` });
    expect(config.administradores).toEqual([`0x${"f".repeat(40)}`]);
    expect(() => leerConfiguracion({ ...valida, ORACULO_ADMINISTRADORES: "admin" })).toThrow(
      /ORACULO_ADMINISTRADORES contiene direcciones inválidas/,
    );
  });

  it("exige la dirección del LeaseManager", () => {
    const { ORACULO_LEASE_MANAGER: _, ...sinLeaseManager } = valida;
    expect(() => leerConfiguracion(sinLeaseManager)).toThrow(/Falta ORACULO_LEASE_MANAGER/);
    expect(() => leerConfiguracion({ ...valida, ORACULO_LEASE_MANAGER: "0x1" })).toThrow(
      /ORACULO_LEASE_MANAGER tiene un formato inválido/,
    );
  });

  it("informa todos los errores juntos", () => {
    const leer = () =>
      leerConfiguracion({
        ...valida,
        ORACULO_EAS: "0x123",
        ORACULO_CHAIN_ID: "uno",
        ORACULO_FIRMANTES_IDP: "no-es-direccion",
        ORACULO_CLAVE_PRIVADA: "",
        ORACULO_VIGENCIA_DIAS: "{",
      });
    expect(leer).toThrow(ConfiguracionInvalida);
    expect(leer).toThrow(
      /ORACULO_CHAIN_ID.*ORACULO_EAS.*ORACULO_CLAVE_PRIVADA|ORACULO_FIRMANTES_IDP.*ORACULO_VIGENCIA_DIAS/,
    );
  });
});
