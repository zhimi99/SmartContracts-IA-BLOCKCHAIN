import activar from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.operar-arriendo.activar.json" with {
  type: "json",
};
import crear from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.operar-arriendo.crear.json" with {
  type: "json",
};
import firmar from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.operar-arriendo.firmar.json" with {
  type: "json",
};
import liquidar from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.operar-arriendo.liquidar-deuda.json" with {
  type: "json",
};
import mora from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.operar-arriendo.marcar-mora.json" with {
  type: "json",
};
import pago from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.operar-arriendo.registrar-pago.json" with {
  type: "json",
};
import terminar from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.operar-arriendo.terminar.json" with {
  type: "json",
};
import ejecutada from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.resultado-operacion.json" with {
  type: "json",
};
import { decodeAbiParameters, decodeFunctionData, parseAbiParameters } from "viem";
import { describe, expect, it } from "vitest";
import { mismaOperacion, requiereDecision } from "../../src/domain/arriendo.js";
import { FirmaInvalida } from "../../src/domain/errores.js";
import {
  aMensajeResultadoOperacion,
  aSolicitudOperacion,
  MensajeInvalido,
} from "../../src/infrastructure/cola/mensajes.js";
import { codificarParametros, VerificadorEip712 } from "../../src/infrastructure/firma/verificador-eip712.js";
import { ABI_LEASE_MANAGER } from "../../src/infrastructure/ledger/abi-lease-manager.js";
import { codificarLlamada } from "../../src/infrastructure/ledger/ledger-arriendos.js";

const verificador = new VerificadorEip712(1337);
const conDecision = [activar, pago, liquidar, terminar];

describe("ejemplos de oraculo.operar-arriendo", () => {
  it.each([crear, firmar, activar, pago, mora, liquidar, terminar].map((e) => [e.operacion, e]))(
    "%s cumple el contrato y se convierte en una instrucción",
    (operacion, ejemplo) => {
      const solicitud = aSolicitudOperacion(ejemplo);
      expect(solicitud.instruccion.operacion).toBe(operacion);
      expect(solicitud.contratoId).toBe(ejemplo.contratoId);
      expect(Boolean(solicitud.decisionAdministrador)).toBe(requiereDecision(solicitud.instruccion));
    },
  );

  it.each(conDecision.map((e) => [e.operacion, e]))(
    "la decisión de %s es del administrador y está atada a la operación y sus parámetros",
    async (_, ejemplo) => {
      const solicitud = aSolicitudOperacion(ejemplo);
      const { instruccion, decisionAdministrador: decision } = solicitud;
      if (!decision || !requiereDecision(instruccion)) throw new Error("el ejemplo debe traer la decisión");

      expect(await verificador.recuperarAutorizador(solicitud, decision)).toBe(
        ejemplo.decisionAdministrador.firmante,
      );
      expect(verificador.hashParametros(instruccion)).toBe(decision.parametrosHash);
      expect(
        await verificador.recuperarAutorizador({ ...solicitud, operacionId: crear.operacionId }, decision),
      ).not.toBe(ejemplo.decisionAdministrador.firmante);
      expect(await verificador.recuperarAutorizador(solicitud, { ...decision, leaseId: "8" })).not.toBe(
        ejemplo.decisionAdministrador.firmante,
      );
    },
  );

  it("una firma malformada o un leaseId ilegible son FirmaInvalida", async () => {
    const solicitud = aSolicitudOperacion(activar);
    const decision = solicitud.decisionAdministrador;
    if (!decision) throw new Error("el ejemplo debe traer la decisión");
    await expect(
      verificador.recuperarAutorizador(solicitud, { ...decision, firma: "0x12" }),
    ).rejects.toBeInstanceOf(FirmaInvalida);
    await expect(
      verificador.recuperarAutorizador(solicitud, { ...decision, leaseId: "siete" }),
    ).rejects.toBeInstanceOf(FirmaInvalida);
  });

  it("normaliza los hex a minúsculas y descarta los campos informativos", () => {
    const solicitud = aSolicitudOperacion(crear);
    if (solicitud.instruccion.operacion !== "CREAR") throw new Error();
    expect(solicitud.instruccion.terminos.arrendador).toBe(
      crear.parametros.terminos.arrendador.toLowerCase(),
    );
    expect(solicitud.instruccion.calendario).toEqual(crear.parametros.calendario);

    const firma = aSolicitudOperacion(firmar).instruccion;
    expect(firma).toEqual({ operacion: "FIRMAR", firma: firmar.parametros.firma.toLowerCase() });
    expect(aSolicitudOperacion(activar).decisionAdministrador).not.toHaveProperty("firmante");
  });

  it("rechaza lo que no cumple el contrato", () => {
    const { decisionAdministrador: _, ...sinDecision } = activar;
    expect(() => aSolicitudOperacion(sinDecision)).toThrow(MensajeInvalido);
    expect(() =>
      aSolicitudOperacion({ ...mora, decisionAdministrador: activar.decisionAdministrador }),
    ).toThrow(MensajeInvalido);
    expect(() => aSolicitudOperacion({ ...pago, operacion: "PAGAR" })).toThrow(MensajeInvalido);
  });

  it("reconoce la misma operación aunque la instrucción vuelva con otro orden de claves", () => {
    const solicitud = aSolicitudOperacion(pago);
    const reordenada = {
      ...solicitud,
      instruccion: { pagadoEn: 1807488000, periodo: 2, operacion: "REGISTRAR_PAGO" },
    };
    expect(mismaOperacion(solicitud, reordenada as typeof solicitud)).toBe(true);
    expect(mismaOperacion(solicitud, { ...solicitud, contratoId: crear.operacionId })).toBe(false);
  });
});

describe("resultados de oraculo.resultado-operacion", () => {
  const ahora = new Date("2027-04-12T16:20:03Z");

  it("publica lo que cumple el contrato", () => {
    const { id: _, ocurridoEn: __, ...resultado } = ejecutada;
    expect(aMensajeResultadoOperacion(resultado as never, ahora)).toMatchObject({
      estado: "EJECUTADA",
      ocurridoEn: "2027-04-12T16:20:03.000Z",
    });
  });

  it("no publica una operación rechazada con estado del arriendo", () => {
    expect(() =>
      aMensajeResultadoOperacion(
        {
          estado: "RECHAZADA",
          operacionId: ejecutada.operacionId,
          contratoId: ejecutada.contratoId,
          operacion: "ACTIVAR",
          motivo: "DECISION_INVALIDA",
          detalle: "",
          arriendo: ejecutada.arriendo,
        } as never,
        ahora,
      ),
    ).toThrow(MensajeInvalido);
  });
});

describe("llamadas al LeaseManager", () => {
  const decodificar = (ejemplo: unknown, leaseId?: string, venceEn?: number) => {
    const { instruccion } = aSolicitudOperacion(ejemplo);
    return decodeFunctionData({
      abi: ABI_LEASE_MANAGER,
      data: codificarLlamada({
        instruccion,
        ...(leaseId ? { leaseId } : {}),
        ...(venceEn === undefined ? {} : { venceEn }),
      }),
    });
  };

  it("crear lleva los términos del struct Terms, el calendario y las atestaciones", () => {
    const { functionName, args } = decodificar(crear);
    expect(functionName).toBe("createLease");
    expect(args?.[0]).toMatchObject({
      rent: 45000n,
      deposit: 90000n,
      startsAt: 1801440000n,
      periods: 12,
      graceDays: 5,
      lateFeeBps: 500,
      policyVersion: 3,
    });
    expect(args?.[1]).toEqual(crear.parametros.calendario.map(BigInt));
    expect(args?.[2]).toEqual(crear.parametros.atestaciones);
  });

  it("pagos y mora usan el vencimiento que resolvió el oráculo, no uno del mensaje", () => {
    expect(decodificar(pago, "7", 1806883200)).toMatchObject({
      functionName: "recordPayment",
      args: [7n, 1806883200n, 1807488000n],
    });
    expect(decodificar(mora, "7", 1809475200)).toMatchObject({
      functionName: "markDelinquent",
      args: [7n, 1809475200n],
    });
    expect(() => decodificar(mora, "7")).toThrow(/venceEn/);
    expect(() => decodificar(activar)).toThrow(/leaseId/);
  });

  it("el resto de las operaciones lleva el leaseId y sus parámetros", () => {
    expect(decodificar(firmar, "7")).toMatchObject({
      functionName: "sign",
      args: [7n, firmar.parametros.firma],
    });
    expect(decodificar(activar, "7")).toMatchObject({ functionName: "activate", args: [7n] });
    expect(decodificar(liquidar, "7")).toMatchObject({ functionName: "settleDebt", args: [7n, 2250n] });
    expect(decodificar(terminar, "7")).toMatchObject({ functionName: "terminate", args: [7n, 1] });
  });

  it("los parámetros firmados por el administrador son los de la llamada, sin el leaseId", () => {
    expect(codificarParametros({ operacion: "ACTIVAR" })).toBe("0x");
    expect(
      decodeAbiParameters(
        parseAbiParameters("uint32 periodo, uint64 pagadoEn"),
        codificarParametros({ operacion: "REGISTRAR_PAGO", periodo: 2, pagadoEn: 1807488000 }),
      ),
    ).toEqual([2, 1807488000n]);
  });
});
