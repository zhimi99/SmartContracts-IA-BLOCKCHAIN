import { describe, expect, it } from "vitest";
import {
  aplicarResultadoOraculo,
  decidirRevision,
  esVigente,
  exigirRevocable,
  iniciarValidacion,
  puedeValidarse,
  type ResultadoOraculo,
  rechazarSinValidacion,
  registrarDecisionIa,
} from "../../../src/domain/documento.js";
import { Conflicto } from "../../../src/domain/errores.js";
import type { Documento, EstadoDocumento, Hex } from "../../../src/domain/modelos.js";

const T0 = new Date("2026-10-23T10:00:00Z");
const T1 = new Date("2026-10-23T10:05:00Z");
const T2 = new Date("2026-10-23T10:10:00Z");
const h = (n: string): Hex => `0x${n.repeat(64).slice(0, 64)}`;

function documento(estado: EstadoDocumento, extra: Partial<Documento> = {}): Documento {
  return {
    id: "doc-1",
    expedienteId: "exp-1",
    parteId: "parte-1",
    tipo: "CEDULA",
    estado,
    sha256: h("a"),
    sal: h("b"),
    huella: h("c"),
    mime: "application/pdf",
    tamano: 10,
    claveAlmacen: "expedientes/exp-1/documentos/doc-1",
    creadoEn: T0,
    actualizadoEn: T0,
    ...extra,
  };
}

const atestado: ResultadoOraculo = {
  estado: "ATESTADO",
  documentoId: "doc-1",
  ocurridoEn: T1,
  easUid: h("e"),
  txHash: h("f"),
  bloque: 7,
  receptor: `0x${"1".repeat(40)}`,
};
const rechazo = (ocurridoEn: Date, detalle?: string): ResultadoOraculo => ({
  estado: "RECHAZADO",
  documentoId: "doc-1",
  ocurridoEn,
  motivo: "TRANSACCION_REVERTIDA",
  ...(detalle ? { detalle } : {}),
});
const revocado: ResultadoOraculo = {
  estado: "REVOCADO",
  documentoId: "doc-1",
  ocurridoEn: T2,
  easUid: h("e"),
  txHash: h("9"),
  bloque: 9,
  revocador: `0x${"2".repeat(40)}`,
};

describe("máquina de estados del documento", () => {
  it("recorre recibido, procesando y la decisión del motor IA", () => {
    const procesando = iniciarValidacion(documento("RECIBIDO"), T1);
    expect(procesando).toMatchObject({ estado: "PROCESANDO", actualizadoEn: T1 });
    expect(iniciarValidacion(procesando, T1).estado).toBe("PROCESANDO");
    expect(registrarDecisionIa(procesando, "APROBADO", T2)).toMatchObject({ estado: "APROBADO" });
    expect(registrarDecisionIa(procesando, "APROBADO", T2).motivoRechazo).toBeUndefined();
    expect(registrarDecisionIa(procesando, "RECHAZADO", T2).motivoRechazo).toBe("Rechazado por el motor IA");
    expect(() => registrarDecisionIa(documento("RECIBIDO"), "APROBADO", T2)).toThrow(Conflicto);
  });

  it("solo valida y rechaza sin validar lo que aún no tiene resultado", () => {
    expect(puedeValidarse(documento("RECIBIDO"))).toBe(true);
    expect(puedeValidarse(documento("APROBADO"))).toBe(false);
    expect(rechazarSinValidacion(documento("PROCESANDO"), "Ilegible", T1)).toMatchObject({
      estado: "RECHAZADO",
      motivoRechazo: "Ilegible",
    });
    expect(() => rechazarSinValidacion(documento("ATESTADO"), "Ilegible", T1)).toThrow(/ATESTADO/);
  });

  it("decide la revisión humana solo en REVISION_HUMANA", () => {
    expect(decidirRevision(documento("REVISION_HUMANA"), "APROBADO", T1).estado).toBe("APROBADO");
    expect(decidirRevision(documento("REVISION_HUMANA"), "RECHAZADO", T1).motivoRechazo).toBe(
      "Rechazado en revisión humana",
    );
    expect(() => decidirRevision(documento("APROBADO"), "APROBADO", T1)).toThrow(Conflicto);
  });

  it("considera vigentes los documentos que no fueron rechazados ni revocados", () => {
    expect(esVigente(documento("REVISION_HUMANA"))).toBe(true);
    expect(esVigente(documento("RECHAZADO"))).toBe(false);
    expect(esVigente(documento("REVOCADO"))).toBe(false);
  });

  it("revoca solo un documento atestado con su atestación", () => {
    expect(() => exigirRevocable(documento("APROBADO"))).toThrow(Conflicto);
    expect(() => exigirRevocable(documento("ATESTADO"))).toThrow(/sin|no tiene/);
    const conAtestacion = aplicarResultadoOraculo(documento("APROBADO"), atestado)?.documento as Documento;
    expect(exigirRevocable(conAtestacion).easUid).toBe(h("e"));
  });
});

describe("resultados del oráculo (ADR 0015)", () => {
  it("atesta un documento aprobado y borra un rechazo previo del oráculo", () => {
    const r = aplicarResultadoOraculo(documento("RECHAZADO", { motivoRechazo: "TRANSACCION_REVERTIDA" }), {
      ...atestado,
      revisor: `0x${"3".repeat(40)}`,
    });
    expect(r?.efecto).toBe("ATESTADO");
    expect(r?.documento).toMatchObject({
      estado: "ATESTADO",
      oraculoOcurridoEn: T1,
      atestacion: { easUid: h("e"), bloque: 7, revisor: `0x${"3".repeat(40)}`, atestadaEn: T1 },
    });
    expect(r?.documento.motivoRechazo).toBeUndefined();
  });

  it("ignora repeticiones y resultados que no corresponden al estado", () => {
    const yaAtestado = aplicarResultadoOraculo(documento("APROBADO"), atestado)?.documento as Documento;
    expect(aplicarResultadoOraculo(yaAtestado, atestado)).toBeNull();
    expect(aplicarResultadoOraculo(documento("PROCESANDO"), atestado)).toBeNull();
    expect(aplicarResultadoOraculo(yaAtestado, rechazo(T2))).toBeNull();
    expect(aplicarResultadoOraculo(documento("APROBADO"), revocado)).toBeNull();
    expect(aplicarResultadoOraculo(documento("ATESTADO"), revocado)).toBeNull();
  });

  it("rechaza un documento aprobado con el motivo y descarta rechazos anteriores al último resultado", () => {
    const r = aplicarResultadoOraculo(documento("APROBADO"), rechazo(T1, "gas insuficiente"));
    expect(r?.documento).toMatchObject({
      estado: "RECHAZADO",
      motivoRechazo: "TRANSACCION_REVERTIDA: gas insuficiente",
      oraculoOcurridoEn: T1,
    });
    const reintentado = documento("APROBADO", { oraculoOcurridoEn: T2 });
    expect(aplicarResultadoOraculo(reintentado, rechazo(T1))).toBeNull();
  });

  it("revoca la atestación y conserva sus datos", () => {
    const yaAtestado = aplicarResultadoOraculo(documento("APROBADO"), atestado)?.documento as Documento;
    const r = aplicarResultadoOraculo(yaAtestado, revocado);
    expect(r?.efecto).toBe("REVOCADO");
    expect(r?.documento.atestacion).toMatchObject({
      easUid: h("e"),
      revocador: `0x${"2".repeat(40)}`,
      revocacionTx: h("9"),
      revocacionBloque: 9,
      revocadaEn: T2,
    });
  });

  it("una revocación rechazada deja la atestación vigente", () => {
    const yaAtestado = aplicarResultadoOraculo(documento("APROBADO"), atestado)?.documento as Documento;
    const rechazada: ResultadoOraculo = {
      estado: "REVOCACION_RECHAZADA",
      documentoId: "doc-1",
      ocurridoEn: T2,
      motivo: "ADMINISTRADOR_NO_AUTORIZADO",
    };
    expect(aplicarResultadoOraculo(yaAtestado, rechazada)).toEqual({
      documento: yaAtestado,
      efecto: "REVOCACION_RECHAZADA",
    });
    expect(aplicarResultadoOraculo(documento("REVOCADO"), rechazada)).toBeNull();
  });
});
