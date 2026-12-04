import { describe, expect, it } from "vitest";
import type { Arriendo } from "../../src/domain/arriendo.js";
import { type AtestacionConfirmada, Decision, TipoDocumento } from "../../src/domain/modelos.js";
import { type Firmantes, PoliticaOraculo } from "../../src/domain/politica.js";
import {
  ADMIN,
  AHORA,
  bytes32,
  CALENDARIO,
  CONTRATO,
  crear,
  DIGEST,
  decisionArriendo,
  EMITIDO_EN,
  IDP,
  operacion,
  PARAMETROS,
  PRIMER_UID,
  RECEPTOR,
  revision,
  revocacion,
  solicitud,
  TERCERO,
  TERMINOS,
} from "../apoyo/dobles.js";

const politica = new PoliticaOraculo({
  firmantesAutorizados: [IDP],
  administradoresAutorizados: [ADMIN],
  antiguedadMaximaSegundos: 3_600,
  toleranciaFuturoSegundos: 120,
  plazoRevisionSegundos: 7 * 86_400,
  pagosHabilitados: true,
});
const delIdp: Firmantes = { idp: IDP };
const revisada = (administrador = ADMIN): Firmantes => ({
  idp: IDP,
  revision: { administrador, resultadoDigest: DIGEST },
});

describe("PoliticaOraculo", () => {
  it("acepta un resultado aprobado, reciente y firmado por el IDP", () => {
    expect(politica.evaluar(solicitud(), delIdp, AHORA)).toBeNull();
  });

  it("compara firmantes sin distinguir mayúsculas (checksum EIP-55)", () => {
    expect(politica.evaluar(solicitud(), { idp: IDP.toLowerCase() as typeof IDP }, AHORA)).toBeNull();
  });

  it.each([
    ["FIRMANTE_NO_AUTORIZADO", solicitud(), { idp: TERCERO }],
    ["DECISION_NO_APROBADA", solicitud({ resultado: { decision: Decision.RECHAZADO } }), delIdp],
    ["RESULTADO_VENCIDO", solicitud({ resultado: { emitidoEn: EMITIDO_EN - 3_600 } }), delIdp],
    ["RESULTADO_FUTURO", solicitud({ resultado: { emitidoEn: EMITIDO_EN + 60 + 121 } }), delIdp],
    ["RECEPTOR_INVALIDO", solicitud({ receptor: `0x${"0".repeat(40)}` }), delIdp],
  ] as const)("rechaza con %s", (motivo, s, firmantes) => {
    expect(politica.evaluar(s, firmantes, AHORA)?.motivo).toBe(motivo);
  });

  it("tolera el desfase de reloj configurado", () => {
    expect(
      politica.evaluar(solicitud({ resultado: { emitidoEn: EMITIDO_EN + 60 + 120 } }), delIdp, AHORA),
    ).toBeNull();
  });

  it("calcula el vencimiento por tipo de documento desde la validación", () => {
    const dia = 86_400;
    expect(politica.vencimiento(solicitud())).toBe(EMITIDO_EN + 365 * dia);
    expect(politica.vencimiento(solicitud({ resultado: { tipo: TipoDocumento.ROL_DE_PAGOS } }))).toBe(
      EMITIDO_EN + 90 * dia,
    );
    const sinVencimiento = new PoliticaOraculo({
      firmantesAutorizados: [IDP],
      antiguedadMaximaSegundos: 1,
      toleranciaFuturoSegundos: 0,
      vigenciaDias: { [TipoDocumento.CEDULA]: 0 },
    });
    expect(sinVencimiento.vencimiento(solicitud())).toBe(0);
  });

  it("exige al menos un firmante autorizado", () => {
    expect(
      () =>
        new PoliticaOraculo({
          firmantesAutorizados: [],
          antiguedadMaximaSegundos: 1,
          toleranciaFuturoSegundos: 0,
        }),
    ).toThrow(/firmante/);
  });
});

describe("PoliticaOraculo: revisión humana (ADR 0015)", () => {
  it("acepta un resultado en revisión aprobado por un administrador autorizado", () => {
    expect(politica.evaluar(revision(), revisada(), AHORA)).toBeNull();
  });

  it("acepta un resultado en revisión de varios días, dentro del plazo de revisión", () => {
    const cuatroDias = 4 * 86_400;
    const s = revision({}, { resultado: { emitidoEn: EMITIDO_EN - cuatroDias } });
    expect(politica.evaluar(s, revisada(), AHORA)).toBeNull();
  });

  it.each([
    ["REVISION_SIN_DECISION", solicitud({ resultado: { decision: Decision.REVISION_HUMANA } }), revisada()],
    ["DECISION_INVALIDA", revision(), delIdp],
    ["ADMINISTRADOR_NO_AUTORIZADO", revision(), revisada(TERCERO)],
    ["DECISION_NO_APROBADA", revision({ decision: Decision.RECHAZADO }), revisada()],
    ["DECISION_INVALIDA", revision({ resultadoDigest: bytes32(0xd2) }), revisada()],
    ["DECISION_INVALIDA", revision({ docHash: bytes32(9) }), revisada()],
    ["DECISION_INVALIDA", revision({ decididoEn: EMITIDO_EN - 1 }), revisada()],
    ["DECISION_INVALIDA", revision({ decididoEn: EMITIDO_EN + 60 + 121 }), revisada()],
    [
      "DECISION_VENCIDA",
      revision({ decididoEn: EMITIDO_EN - 3_600 }, { resultado: { emitidoEn: EMITIDO_EN - 4_000 } }),
      revisada(),
    ],
    [
      "RESULTADO_VENCIDO",
      revision({ decididoEn: EMITIDO_EN }, { resultado: { emitidoEn: EMITIDO_EN - 8 * 86_400 } }),
      revisada(),
    ],
  ] as const)("rechaza con %s", (motivo, s, firmantes) => {
    expect(politica.evaluar(s, firmantes, AHORA)?.motivo).toBe(motivo);
  });

  it("un resultado aprobado no admite decisión del administrador", () => {
    const { decisionAdministrador } = revision();
    const s = solicitud({ ...(decisionAdministrador ? { decisionAdministrador } : {}) });
    expect(politica.evaluar(s, revisada(), AHORA)?.motivo).toBe("DECISION_INVALIDA");
  });

  it("sin administradores configurados no acepta ninguna decisión", () => {
    const soloIdp = new PoliticaOraculo({
      firmantesAutorizados: [IDP],
      antiguedadMaximaSegundos: 3_600,
      toleranciaFuturoSegundos: 120,
    });
    expect(soloIdp.evaluar(revision(), revisada(), AHORA)?.motivo).toBe("ADMINISTRADOR_NO_AUTORIZADO");
  });
});

describe("PoliticaOraculo: revocación (ADR 0015)", () => {
  const confirmada: AtestacionConfirmada = {
    estado: "CONFIRMADA",
    documentoId: solicitud().documentoId,
    docHash: bytes32(1),
    receptor: RECEPTOR,
    txHash: bytes32(0x7001),
    easUid: PRIMER_UID,
    bloque: 100,
    creadaEn: AHORA,
    actualizadaEn: AHORA,
  };

  it("acepta la revocación firmada por un administrador autorizado", () => {
    expect(politica.evaluarRevocacion(revocacion(), ADMIN, confirmada, AHORA)).toBeNull();
  });

  it.each([
    ["ADMINISTRADOR_NO_AUTORIZADO", revocacion(), TERCERO],
    ["DECISION_INVALIDA", revocacion({ docHash: bytes32(9) }), ADMIN],
    ["DECISION_INVALIDA", revocacion({ decididoEn: EMITIDO_EN + 60 + 121 }), ADMIN],
    ["DECISION_VENCIDA", revocacion({ decididoEn: EMITIDO_EN + 60 - 3_601 }), ADMIN],
  ] as const)("rechaza con %s", (motivo, s, administrador) => {
    expect(politica.evaluarRevocacion(s, administrador, confirmada, AHORA)?.motivo).toBe(motivo);
  });
});

describe("PoliticaOraculo.evaluarOperacion (ADR 0016)", () => {
  const arriendo: Arriendo = { contratoId: CONTRATO, leaseId: "1", calendario: CALENDARIO };
  const decision = { administrador: ADMIN, parametrosHash: PARAMETROS };
  const motivo = (...args: Parameters<PoliticaOraculo["evaluarOperacion"]>) =>
    politica.evaluarOperacion(...args)?.motivo ?? null;

  it("acepta crear un arriendo con un vencimiento por período dentro del plazo", () => {
    expect(motivo(operacion(crear()), { arriendo: null }, AHORA)).toBeNull();
  });

  it.each([
    ["con menos vencimientos que períodos", CALENDARIO.slice(0, 2)],
    ["con un vencimiento antes del inicio", [TERMINOS.inicio - 1, ...CALENDARIO.slice(1)]],
    ["con un vencimiento después del fin", [...CALENDARIO.slice(0, 2), TERMINOS.fin + 1]],
    ["con vencimientos que no crecen", [CALENDARIO[0] ?? 0, CALENDARIO[0] ?? 0, CALENDARIO[2] ?? 0]],
  ])("rechaza un calendario %s", (_, calendario) => {
    expect(motivo(operacion(crear({ calendario })), { arriendo: null }, AHORA)).toBe("CALENDARIO_INVALIDO");
  });

  it("crear no admite decisión del administrador", () => {
    const solicitud = operacion(crear(), { decisionAdministrador: decisionArriendo() });
    expect(motivo(solicitud, { arriendo: null, decision }, AHORA)).toBe("DECISION_INVALIDA");
  });

  it("una decisión sin firma verificada no autoriza nada", () => {
    const solicitud = operacion({ operacion: "ACTIVAR" }, { decisionAdministrador: decisionArriendo() });
    expect(motivo(solicitud, { arriendo }, AHORA)).toBe("DECISION_INVALIDA");
  });

  it("rechaza una decisión tomada en el futuro", () => {
    const solicitud = operacion(
      { operacion: "ACTIVAR" },
      { decisionAdministrador: decisionArriendo({ decididoEn: EMITIDO_EN + 60 + 121 }) },
    );
    expect(motivo(solicitud, { arriendo, decision }, AHORA)).toBe("DECISION_INVALIDA");
  });

  it("acepta un pago del período pendiente y rechaza uno fuera del calendario", () => {
    const pago = (periodo: number) =>
      operacion(
        { operacion: "REGISTRAR_PAGO", periodo, pagadoEn: EMITIDO_EN },
        { decisionAdministrador: decisionArriendo() },
      );
    expect(motivo(pago(2), { arriendo, decision, periodosPagados: 2 }, AHORA)).toBeNull();
    expect(motivo(pago(3), { arriendo, decision, periodosPagados: 3 }, AHORA)).toBe("PERIODO_NO_PENDIENTE");
    expect(motivo(pago(0), { arriendo, decision }, AHORA)).toBe("PERIODO_NO_PENDIENTE");
  });

  it("terminar y liquidar deuda solo exigen la decisión y el arriendo", () => {
    const terminar = operacion(
      { operacion: "TERMINAR", motivo: "INCUMPLIMIENTO" },
      { decisionAdministrador: decisionArriendo() },
    );
    expect(motivo(terminar, { arriendo, decision }, AHORA)).toBeNull();
    expect(motivo(terminar, { arriendo: null, decision }, AHORA)).toBe("ARRIENDO_NO_ENCONTRADO");
    expect(motivo(operacion({ operacion: "LIQUIDAR_DEUDA", monto: "1" }), { arriendo }, AHORA)).toBe(
      "DECISION_REQUERIDA",
    );
  });
});

describe("PoliticaOraculo sin módulo de pagos (ADR 0030)", () => {
  const registro = new PoliticaOraculo({
    firmantesAutorizados: [IDP],
    administradoresAutorizados: [ADMIN],
    antiguedadMaximaSegundos: 3_600,
    toleranciaFuturoSegundos: 120,
  });
  const arriendo: Arriendo = { contratoId: CONTRATO, leaseId: "1", calendario: CALENDARIO };
  const decision = { administrador: ADMIN, parametrosHash: PARAMETROS };
  const conDecision = { decisionAdministrador: decisionArriendo() };

  it.each([
    { operacion: "REGISTRAR_PAGO", periodo: 0, pagadoEn: EMITIDO_EN },
    { operacion: "MARCAR_MORA", periodo: 0 },
    { operacion: "LIQUIDAR_DEUDA", monto: "1" },
  ] as const)("rechaza $operacion con PAGOS_DESHABILITADOS, aunque traiga la decisión", (instruccion) => {
    const solicitud = operacion(instruccion, instruccion.operacion === "MARCAR_MORA" ? {} : conDecision);
    const rechazo = registro.evaluarOperacion(solicitud, { arriendo, decision, periodosPagados: 0 }, AHORA);
    expect(rechazo?.motivo).toBe("PAGOS_DESHABILITADOS");
  });

  it("sigue registrando el ciclo de vida del contrato", () => {
    expect(registro.evaluarOperacion(operacion(crear()), { arriendo: null }, AHORA)).toBeNull();
    for (const instruccion of [
      { operacion: "ACTIVAR" },
      { operacion: "TERMINAR", motivo: "MUTUO_ACUERDO" },
    ] as const) {
      expect(
        registro.evaluarOperacion(operacion(instruccion, conDecision), { arriendo, decision }, AHORA),
      ).toBeNull();
    }
  });
});
