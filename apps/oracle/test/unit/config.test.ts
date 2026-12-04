import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
      firma: { tipo: "local", clavePrivada: `0x${"c".repeat(64)}` },
      pagosHabilitados: false,
    });
    expect(config.direccionOraculo).toBeUndefined();
  });

  it("enciende el módulo de pagos con ORACULO_PAGOS_HABILITADOS (ADR 0030)", () => {
    expect(leerConfiguracion({ ...valida, ORACULO_PAGOS_HABILITADOS: "true" }).pagosHabilitados).toBe(true);
    expect(leerConfiguracion({ ...valida, ORACULO_PAGOS_HABILITADOS: "no" }).pagosHabilitados).toBe(false);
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

  describe("firmante", () => {
    const { ORACULO_CLAVE_PRIVADA: _, ...sinClave } = valida;
    const vault = { ...sinClave, ORACULO_FIRMANTE: "vault", ORACULO_VAULT_ADDR: "http://vault:8200/" };

    it("con Vault y AppRole no necesita la clave privada", () => {
      const config = leerConfiguracion({
        ...vault,
        ORACULO_VAULT_ROLE_ID: "rol",
        ORACULO_VAULT_SECRET_ID: "secreto",
        ORACULO_DIRECCION: `0x${"9".repeat(40)}`,
      });
      expect(config.firma).toEqual({
        tipo: "vault",
        url: "http://vault:8200",
        montaje: "oraculo-eth",
        clave: "oraculo",
        autenticacion: { roleId: "rol", secretId: "secreto" },
      });
      expect(config.direccionOraculo).toBe(`0x${"9".repeat(40)}`);
    });

    it("lee el secret_id de un archivo y acepta un token en desarrollo", () => {
      const archivo = join(mkdtempSync(join(tmpdir(), "oraculo-")), "secret_id");
      writeFileSync(archivo, "secreto-del-archivo\n");
      const config = leerConfiguracion({
        ...vault,
        ORACULO_VAULT_MONTAJE: "/otro/",
        ORACULO_VAULT_CLAVE: "oraculo-2",
        ORACULO_VAULT_ROLE_ID: "rol",
        ORACULO_VAULT_SECRET_ID_ARCHIVO: archivo,
      });
      expect(config.firma).toMatchObject({
        montaje: "otro",
        clave: "oraculo-2",
        autenticacion: { roleId: "rol", secretId: "secreto-del-archivo" },
      });
      expect(leerConfiguracion({ ...vault, ORACULO_VAULT_TOKEN: "t" }).firma).toMatchObject({
        autenticacion: { token: "t" },
      });
    });

    it("rechaza la clave privada en el entorno, credenciales ambiguas o ausentes y valores inválidos", () => {
      const leer = (env: Record<string, string>) => () => leerConfiguracion({ ...vault, ...env });
      expect(leer({ ORACULO_CLAVE_PRIVADA: valida.ORACULO_CLAVE_PRIVADA, ORACULO_VAULT_TOKEN: "t" })).toThrow(
        /ORACULO_CLAVE_PRIVADA no se usa con ORACULO_FIRMANTE=vault/,
      );
      expect(leer({ ORACULO_VAULT_TOKEN: "t", ORACULO_VAULT_ROLE_ID: "rol" })).toThrow(/no ambos/);
      expect(leer({ ORACULO_VAULT_ROLE_ID: "rol" })).toThrow(/falta ORACULO_VAULT_ROLE_ID/);
      expect(leer({ ORACULO_VAULT_TOKEN: "t", ORACULO_VAULT_SECRET_ID_ARCHIVO: "/no/existe" })).toThrow(
        /No se pudo leer ORACULO_VAULT_SECRET_ID_ARCHIVO/,
      );
      expect(leer({ ORACULO_VAULT_TOKEN: "t", ORACULO_VAULT_ADDR: "vault:8200" })).toThrow(/URL http/);
      expect(leer({ ORACULO_VAULT_TOKEN: "t", ORACULO_VAULT_CLAVE: "a/b" })).toThrow(/ORACULO_VAULT_CLAVE/);
      expect(leer({ ORACULO_VAULT_TOKEN: "t", ORACULO_DIRECCION: "0x1" })).toThrow(/ORACULO_DIRECCION/);
      const { ORACULO_VAULT_ADDR: __, ...sinUrl } = vault;
      expect(() => leerConfiguracion({ ...sinUrl, ORACULO_VAULT_TOKEN: "t" })).toThrow(
        /Falta ORACULO_VAULT_ADDR/,
      );
      expect(() => leerConfiguracion({ ...valida, ORACULO_FIRMANTE: "kms" })).toThrow(/local o vault/);
    });
  });
});
