import { ErrorApi } from "@gobernanza/sdk";
import { describe, expect, it } from "vitest";
import { contratoEnCurso, expedienteEnCurso, pagosEnCurso } from "./datos/consultas";
import { mensajeDeError } from "./datos/errores";
import {
  acortar,
  esMonto,
  formatearDinero,
  formatearFecha,
  formatearFechaHora,
  hoy,
  porcentaje,
} from "./formato";

describe("formato", () => {
  it("presenta montos, fechas civiles, hashes y porcentajes", () => {
    expect(formatearDinero({ monto: "450.5", moneda: "USD" })).toMatch(/450,50/);
    expect(formatearDinero(undefined)).toBe("—");
    expect(formatearFecha("2026-11-05")).toMatch(/5 nov 2026/);
    expect(formatearFecha("no-es-fecha")).toBe("no-es-fecha");
    expect(formatearFechaHora(null)).toBe("—");
    expect(acortar(`0x${"ab".repeat(32)}`)).toBe("0xabab…abab");
    expect(acortar("0x12")).toBe("0x12");
    expect(porcentaje(0.954)).toBe("95 %");
  });

  it("valida montos como los exige Dinero y da la fecha local de hoy", () => {
    expect(esMonto("450")).toBe(true);
    expect(esMonto("450.25")).toBe(true);
    expect(esMonto("450.255")).toBe(false);
    expect(esMonto("-1")).toBe(false);
    expect(hoy(new Date("2026-11-06T03:00:00Z"))).toMatch(/^2026-11-0[56]$/);
  });
});

describe("seguimiento de operaciones asíncronas", () => {
  it("consulta seguido mientras la IA o el oráculo trabajan", () => {
    expect(expedienteEnCurso({ documentos: [{ estado: "PROCESANDO" }] })).toBe(true);
    expect(expedienteEnCurso({ documentos: [{ estado: "ATESTADO" }, { estado: "RECHAZADO" }] })).toBe(false);
    expect(expedienteEnCurso(undefined)).toBe(false);
    expect(contratoEnCurso({ estado: "BORRADOR" })).toBe(true);
    expect(contratoEnCurso({ estado: "BORRADOR", motivoRechazo: "sin atestaciones" })).toBe(false);
    expect(contratoEnCurso({ estado: "ACTIVO" })).toBe(false);
    expect(pagosEnCurso({ items: [{ estado: "PENDIENTE_ONCHAIN" }] })).toBe(true);
    expect(pagosEnCurso({ items: [{ estado: "REGISTRADO" }] })).toBe(false);
  });
});

describe("mensajes de error", () => {
  const problema = (status: number, extra: object = {}) =>
    new ErrorApi({ type: "about:blank", title: "Conflicto", status, ...extra });

  it("traduce el problema RFC 9457 para la persona usuaria", () => {
    expect(mensajeDeError(problema(401))).toMatch(/sesión venció/);
    expect(mensajeDeError(problema(403, { detail: "No participa" }))).toBe("No participa");
    expect(mensajeDeError(problema(403))).toMatch(/rol no permite/);
    expect(mensajeDeError(new ErrorApi({ type: "x", title: "Límite", status: 429 }, 7))).toMatch(/7 s/);
    expect(mensajeDeError(problema(429))).toMatch(/unos segundos/);
    expect(mensajeDeError(problema(409, { detail: "Ya firmó", errores: ["/motivo"] }))).toBe(
      "Conflicto: Ya firmó · /motivo",
    );
    expect(mensajeDeError(problema(500))).toBe("Conflicto");
    expect(mensajeDeError(new TypeError("Failed to fetch"))).toMatch(/No se pudo contactar/);
    expect(mensajeDeError(new Error("otro"))).toBe("otro");
    expect(mensajeDeError("x")).toBe("Error inesperado");
  });
});
