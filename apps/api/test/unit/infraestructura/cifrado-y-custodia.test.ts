import { createHash } from "node:crypto";
import atestarRevision from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.atestar-documento.revision.json" with {
  type: "json",
};
import activar from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.operar-arriendo.activar.json" with {
  type: "json",
};
import liquidarDeuda from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.operar-arriendo.liquidar-deuda.json" with {
  type: "json",
};
import registrarPago from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.operar-arriendo.registrar-pago.json" with {
  type: "json",
};
import terminar from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.operar-arriendo.terminar.json" with {
  type: "json",
};
import { recoverTypedDataAddress } from "viem";
import { describe, expect, it } from "vitest";
import type { Hex, MensajeResultadoIdp } from "../../../src/domain/modelos.js";
import { CifradorAesGcm, ProveedorClavesLocal } from "../../../src/infrastructure/cifrado/aes-gcm.js";
import {
  CustodiaHkdf,
  derivarClave,
  dominioArriendo,
  TIPOS_ARRIENDO,
  TIPOS_DECISION,
  TIPOS_DECISION_ARRIENDO,
  TIPOS_REVOCACION,
} from "../../../src/infrastructure/custodia/custodia-hkdf.js";
import { GeneradorAleatorio, HuellasSha256 } from "../../../src/infrastructure/sistema.js";

const clave = new Uint8Array(32).fill(7);
const datos = new TextEncoder().encode("contenido del documento");

describe("cifrado AES-256-GCM con contexto (ADR 0018)", () => {
  const c = new CifradorAesGcm();

  it("descifra solo con la misma clave y el mismo contexto", () => {
    const cifrado = c.cifrar(clave, datos, "documento:1");
    expect(cifrado[0]).toBe(1);
    expect(Buffer.from(cifrado).includes(Buffer.from(datos))).toBe(false);
    expect(c.descifrar(clave, cifrado, "documento:1")).toEqual(Buffer.from(datos));
    expect(() => c.descifrar(clave, cifrado, "documento:2")).toThrow();
    expect(() => c.descifrar(new Uint8Array(32), cifrado, "documento:1")).toThrow();
  });

  it("detecta alteraciones y formatos desconocidos", () => {
    const cifrado = c.cifrar(clave, datos, "x");
    const alterado = Uint8Array.from(cifrado);
    alterado[alterado.length - 1] = (alterado.at(-1) ?? 0) ^ 1;
    expect(() => c.descifrar(clave, alterado, "x")).toThrow();
    const otraVersion = Uint8Array.from(cifrado);
    otraVersion[0] = 2;
    expect(() => c.descifrar(clave, otraVersion, "x")).toThrow(/formato desconocido/);
    expect(() => c.descifrar(clave, new Uint8Array(10), "x")).toThrow(/formato desconocido/);
  });

  it("envuelve claves de datos y protege secretos con la clave maestra", async () => {
    expect(() => new ProveedorClavesLocal(new Uint8Array(16))).toThrow(/32 bytes/);
    const proveedor = new ProveedorClavesLocal(clave);
    const { clave: deDatos, envuelta } = await proveedor.nuevaClaveDeDatos();
    expect(await proveedor.abrirClaveDeDatos(envuelta)).toEqual(Buffer.from(deDatos));
    const protegido = await proveedor.proteger(datos, "webhook:1");
    expect(await proveedor.revelar(protegido, "webhook:1")).toEqual(Buffer.from(datos));
    await expect(proveedor.revelar(protegido, "webhook:2")).rejects.toThrow();
  });
});

describe("huellas y secretos", () => {
  it("calcula la huella con sal como SHA-256(sal ‖ SHA-256(archivo))", () => {
    const huellas = new HuellasSha256();
    const sha = huellas.sha256(datos);
    const sal = huellas.sal();
    expect(sal).toMatch(/^0x[0-9a-f]{64}$/);
    expect(huellas.sal()).not.toBe(sal);
    const esperada = createHash("sha256")
      .update(Buffer.concat([Buffer.from(sal.slice(2), "hex"), createHash("sha256").update(datos).digest()]))
      .digest("hex");
    expect(huellas.huella(sha, sal)).toBe(`0x${esperada}`);
  });

  it("genera secretos de webhook con 32 bytes aleatorios", () => {
    const ids = new GeneradorAleatorio();
    expect(ids.secreto()).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
    expect(ids.uuid()).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("cuentas custodiadas (ADR 0018)", () => {
  const semilla = new Uint8Array(32).fill(1);
  const custodia = new CustodiaHkdf(semilla, 1337);

  it("deriva siempre la misma dirección para el mismo usuario y semilla", () => {
    expect(custodia.direccion("usuario-1")).toBe(new CustodiaHkdf(semilla, 1).direccion("usuario-1"));
    expect(custodia.direccion("usuario-1")).not.toBe(custodia.direccion("usuario-2"));
    expect(new CustodiaHkdf(new Uint8Array(32).fill(2), 1337).direccion("usuario-1")).not.toBe(
      custodia.direccion("usuario-1"),
    );
    expect(derivarClave(semilla, "usuario-1")).toMatch(/^0x[0-9a-f]{64}$/);
    expect(() => new CustodiaHkdf(new Uint8Array(16), 1)).toThrow(/32 bytes/);
  });

  it("calcula el digest del resultado del IDP igual que el vector compartido con el oráculo", () => {
    const resultado = atestarRevision.resultado as MensajeResultadoIdp;
    expect(custodia.digestResultadoIdp(resultado)).toBe(
      atestarRevision.decisionAdministrador.resultadoDigest,
    );
  });

  it("firma la decisión de revisión y la revocación con EIP-712 verificable", async () => {
    const dominio = { name: "GobernanzaBEMANI", version: "1", chainId: 1337 } as const;
    const decision = {
      docHash: atestarRevision.resultado.docHash as Hex,
      resultadoDigest: atestarRevision.decisionAdministrador.resultadoDigest as Hex,
      decision: 1,
      motivoHash: custodia.hashMotivo("Revisado contra el registro"),
      decididoEn: 1_800_003_600,
    };
    const firmada = await custodia.firmarDecisionRevision("admin-1", decision);
    expect(firmada.firmante).toBe(custodia.direccion("admin-1"));
    expect(
      await recoverTypedDataAddress({
        domain: dominio,
        types: TIPOS_DECISION,
        primaryType: "DecisionRevision",
        message: { ...decision, decididoEn: BigInt(decision.decididoEn) },
        signature: firmada.firma,
      }),
    ).toBe(firmada.firmante);

    const revocacion = {
      easUid: `0x${"ab".repeat(32)}` as Hex,
      docHash: decision.docHash,
      motivoHash: decision.motivoHash,
      decididoEn: 1_800_086_400,
    };
    const revocada = await custodia.firmarRevocacion("admin-1", revocacion);
    expect(
      await recoverTypedDataAddress({
        domain: dominio,
        types: TIPOS_REVOCACION,
        primaryType: "RevocacionAtestacion",
        message: { ...revocacion, decididoEn: BigInt(revocacion.decididoEn) },
        signature: revocada.firma,
      }),
    ).toBe(custodia.direccion("admin-1"));
  });
});

describe("firmas del arriendo (ADR 0016)", () => {
  const custodia = new CustodiaHkdf(new Uint8Array(32).fill(1), 1337);
  const leaseManager: Hex = "0x5FbDB2315678afecb367f032d93F642f64180aa3";

  it("calcula parametrosHash igual que los vectores compartidos con el oráculo", () => {
    expect(custodia.hashParametrosArriendo({ operacion: "ACTIVAR" })).toBe(
      activar.decisionAdministrador.parametrosHash,
    );
    expect(
      custodia.hashParametrosArriendo({ operacion: "REGISTRAR_PAGO", ...registrarPago.parametros }),
    ).toBe(registrarPago.decisionAdministrador.parametrosHash);
    expect(
      custodia.hashParametrosArriendo({
        operacion: "LIQUIDAR_DEUDA",
        monto: BigInt(liquidarDeuda.parametros.monto),
      }),
    ).toBe(liquidarDeuda.decisionAdministrador.parametrosHash);
    expect(custodia.hashParametrosArriendo({ operacion: "TERMINAR", motivo: "MUTUO_ACUERDO" })).toBe(
      terminar.decisionAdministrador.parametrosHash,
    );
  });

  it("verifica la decisión del vector con el dominio GobernanzaBEMANI", async () => {
    const d = registrarPago.decisionAdministrador;
    expect(
      await recoverTypedDataAddress({
        domain: { name: "GobernanzaBEMANI", version: "1", chainId: 1337 },
        types: TIPOS_DECISION_ARRIENDO,
        primaryType: "DecisionArriendo",
        message: {
          operacionId: registrarPago.operacionId,
          leaseId: BigInt(d.leaseId),
          operacion: 4,
          parametrosHash: d.parametrosHash as Hex,
          motivoHash: d.motivoHash as Hex,
          decididoEn: BigInt(d.decididoEn),
        },
        signature: d.firma as Hex,
      }),
    ).toBe(d.firmante);
  });

  it("firma la decisión del administrador y los términos que acepta cada parte", async () => {
    const decision = {
      operacionId: "op-1",
      leaseId: "7",
      operacion: 3,
      parametrosHash: custodia.hashParametrosArriendo({ operacion: "ACTIVAR" }),
      motivoHash: custodia.hashMotivo("Depósito recibido"),
      decididoEn: 1_801_526_400,
    };
    const firmada = await custodia.firmarDecisionArriendo("admin-1", decision);
    expect(
      await recoverTypedDataAddress({
        domain: { name: "GobernanzaBEMANI", version: "1", chainId: 1337 },
        types: TIPOS_DECISION_ARRIENDO,
        primaryType: "DecisionArriendo",
        message: { ...decision, leaseId: 7n, decididoEn: BigInt(decision.decididoEn) },
        signature: firmada.firma,
      }),
    ).toBe(custodia.direccion("admin-1"));

    const terminos = {
      leaseId: "7",
      landlord: custodia.direccion("arrendador"),
      tenant: custodia.direccion("arrendatario"),
      rent: 45_000n,
      deposit: 90_000n,
      startsAt: 1_801_440_000,
      endsAt: 1_832_976_000,
      periods: 12,
      graceDays: 5,
      lateFeeBps: 500,
      policyVersion: 1,
      schedule: [1_801_785_600, 1_804_204_800],
    };
    const aceptada = await custodia.firmarArriendo("arrendatario", leaseManager, terminos);
    expect(aceptada.firmante).toBe(terminos.tenant);
    expect(
      await recoverTypedDataAddress({
        domain: dominioArriendo(1337, leaseManager),
        types: TIPOS_ARRIENDO,
        primaryType: "LeaseSignature",
        message: {
          ...terminos,
          leaseId: 7n,
          startsAt: BigInt(terminos.startsAt),
          endsAt: BigInt(terminos.endsAt),
          schedule: terminos.schedule.map(BigInt),
        },
        signature: aceptada.firma,
      }),
    ).toBe(terminos.tenant);
  });
});
