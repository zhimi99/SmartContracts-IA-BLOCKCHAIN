import { describe, expect, it } from "vitest";
import { Decision, TipoDocumento } from "../../src/domain/modelos.js";
import { PoliticaOraculo } from "../../src/domain/politica.js";
import { AHORA, EMITIDO_EN, IDP, solicitud } from "../apoyo/dobles.js";

const politica = new PoliticaOraculo({
  firmantesAutorizados: [IDP],
  antiguedadMaximaSegundos: 3_600,
  toleranciaFuturoSegundos: 120,
});

describe("PoliticaOraculo", () => {
  it("acepta un resultado aprobado, reciente y firmado por el IDP", () => {
    expect(politica.evaluar(solicitud(), IDP, AHORA)).toBeNull();
  });

  it("compara firmantes sin distinguir mayúsculas (checksum EIP-55)", () => {
    expect(politica.evaluar(solicitud(), IDP.toLowerCase() as typeof IDP, AHORA)).toBeNull();
  });

  it.each([
    ["FIRMANTE_NO_AUTORIZADO", solicitud(), "0x0000000000000000000000000000000000000bad"],
    ["DECISION_NO_APROBADA", solicitud({ resultado: { decision: Decision.REVISION_HUMANA } }), IDP],
    ["DECISION_NO_APROBADA", solicitud({ resultado: { decision: Decision.RECHAZADO } }), IDP],
    ["RESULTADO_VENCIDO", solicitud({ resultado: { emitidoEn: EMITIDO_EN - 3_600 } }), IDP],
    ["RESULTADO_FUTURO", solicitud({ resultado: { emitidoEn: EMITIDO_EN + 60 + 121 } }), IDP],
    ["RECEPTOR_INVALIDO", solicitud({ receptor: `0x${"0".repeat(40)}` }), IDP],
  ] as const)("rechaza con %s", (motivo, s, firmante) => {
    expect(politica.evaluar(s, firmante, AHORA)?.motivo).toBe(motivo);
  });

  it("tolera el desfase de reloj configurado", () => {
    expect(
      politica.evaluar(solicitud({ resultado: { emitidoEn: EMITIDO_EN + 60 + 120 } }), IDP, AHORA),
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
