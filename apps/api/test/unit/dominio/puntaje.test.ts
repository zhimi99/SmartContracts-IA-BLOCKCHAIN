import { describe, expect, it } from "vitest";
import type { HistorialArrendatario, TipoDocumento } from "../../../src/domain/modelos.js";
import {
  calcularPuntaje,
  type DocumentoEvaluado,
  type EntradaPuntaje,
  PESOS,
  verificacionDe,
} from "../../../src/domain/puntaje.js";

const SIN_HISTORIAL: HistorialArrendatario = {
  contratos: 0,
  terminados: 0,
  enMora: 0,
  conDeuda: 0,
  pagosPuntuales: 0,
  pagosConMulta: 0,
};
const OBLIGATORIOS: TipoDocumento[] = ["CEDULA", "ROL_DE_PAGOS"];
const verificados: DocumentoEvaluado[] = [
  { tipo: "CEDULA", estado: "ATESTADO", scoreIa: 0.96 },
  { tipo: "ROL_DE_PAGOS", estado: "ATESTADO", scoreIa: 0.94 },
];

/** `ingresoVerificado: undefined` quita el ingreso verificado de la entrada base. */
type Cambios = Partial<Omit<EntradaPuntaje, "ingresoVerificado">> & {
  ingresoVerificado?: bigint | undefined;
};

const entrada = (cambios: Cambios = {}): EntradaPuntaje => {
  const { ingresoVerificado, ...resto } = { ingresoVerificado: 180_000n, ...cambios };
  return {
    ...base,
    ...resto,
    ...(ingresoVerificado !== undefined ? { ingresoVerificado } : {}),
  };
};

const base: Omit<EntradaPuntaje, "ingresoVerificado"> = {
  canon: 45_000n,
  capacidad: 3,
  admiteMascotas: false,
  disponibleDesde: "2026-12-01",
  ocupantes: 2,
  mascotas: false,
  fechaIngreso: "2026-12-05",
  ingresoDeclarado: 180_000n,
  obligatorios: OBLIGATORIOS,
  documentos: verificados,
  historial: SIN_HISTORIAL,
};

const puntos = (p: ReturnType<typeof calcularPuntaje>, clave: string) =>
  p.componentes.find((c) => c.clave === clave)?.puntos;

describe("puntaje BEMANI", () => {
  it("los pesos suman 100", () => {
    expect(Object.values(PESOS).reduce((s, x) => s + x, 0)).toBe(100);
  });

  it("recomienda un perfil verificado con el canon al 25 % de un ingreso respaldado", () => {
    const p = calcularPuntaje(entrada());
    expect(p.version).toBe("bemani-1");
    expect(p.verificacion).toBe("COMPLETA");
    expect(p.relacionCanonIngreso).toBe(0.25);
    expect(puntos(p, "documentos")).toBe(35);
    expect(puntos(p, "capacidad")).toBe(30);
    expect(puntos(p, "historial")).toBe(7.5);
    expect(puntos(p, "confianzaIa")).toBe(9.5);
    expect(puntos(p, "ajuste")).toBe(10);
    expect(p.total).toBe(92);
    expect(p.nivel).toBe("ALTO");
    expect(p.sugerencias.map((s) => s.tipo)).toEqual(["POSITIVA", "POSITIVA", "POSITIVA"]);
    expect(p.sugerencias.some((s) => s.mensaje.includes("coincide con el rol de pagos"))).toBe(true);
  });

  it("sin el rol de pagos verificado, el ingreso declarado vale el 70 %", () => {
    const p = calcularPuntaje(
      entrada({
        ingresoVerificado: undefined,
        documentos: [{ tipo: "CEDULA", estado: "ATESTADO", scoreIa: 0.96 }],
      }),
    );
    expect(puntos(p, "capacidad")).toBe(21);
    expect(p.verificacion).toBe("EN_CURSO");
    expect(p.sugerencias[0]).toEqual({
      tipo: "ACCION",
      mensaje: "Falta que el postulante suba el rol de pagos.",
    });
  });

  it("baja la capacidad por tramos y pide garantías entre 30 % y 50 %", () => {
    const tenso = calcularPuntaje(entrada({ ingresoDeclarado: 120_000n, ingresoVerificado: 120_000n }));
    expect(tenso.relacionCanonIngreso).toBe(0.375);
    expect(puntos(tenso, "capacidad")).toBe(18.8);
    expect(tenso.sugerencias.some((s) => s.tipo === "ACCION" && s.mensaje.includes("garante"))).toBe(true);

    const alto = calcularPuntaje(entrada({ ingresoDeclarado: 100_000n, ingresoVerificado: 100_000n }));
    expect(puntos(alto, "capacidad")).toBe(10);

    const excesivo = calcularPuntaje(entrada({ ingresoDeclarado: 80_000n, ingresoVerificado: 80_000n }));
    expect(puntos(excesivo, "capacidad")).toBe(0);
    expect(excesivo.total).toBe(49);
    expect(excesivo.sugerencias[0]?.tipo).toBe("RIESGO");
  });

  it("si el ingreso declarado no coincide con el rol de pagos usa el menor y advierte", () => {
    const p = calcularPuntaje(entrada({ ingresoDeclarado: 300_000n, ingresoVerificado: 150_000n }));
    expect(p.relacionCanonIngreso).toBe(0.3);
    expect(p.sugerencias.some((s) => s.tipo === "ADVERTENCIA" && s.mensaje.includes("difiere en 50 %"))).toBe(
      true,
    );
  });

  it("sin ingreso no suma capacidad", () => {
    const p = calcularPuntaje(entrada({ ingresoDeclarado: 0n, ingresoVerificado: undefined }));
    expect(puntos(p, "capacidad")).toBe(0);
    expect(p.relacionCanonIngreso).toBeNull();
  });

  it("un documento en revisión humana cuenta a medias y lo advierte", () => {
    const p = calcularPuntaje(
      entrada({
        ingresoVerificado: undefined,
        documentos: [
          { tipo: "CEDULA", estado: "ATESTADO", scoreIa: 0.96 },
          { tipo: "ROL_DE_PAGOS", estado: "REVISION_HUMANA", scoreIa: 0.71 },
        ],
      }),
    );
    expect(p.verificacion).toBe("REQUIERE_REVISION");
    expect(puntos(p, "documentos")).toBe(24.5);
    expect(p.sugerencias.some((s) => s.mensaje.includes("un administrador lo verificará manualmente"))).toBe(
      true,
    );
  });

  it("un documento rechazado deja el puntaje en BAJO aunque lo demás sea bueno", () => {
    const p = calcularPuntaje(
      entrada({
        documentos: [
          { tipo: "CEDULA", estado: "RECHAZADO", scoreIa: 0.22 },
          { tipo: "ROL_DE_PAGOS", estado: "ATESTADO", scoreIa: 0.94 },
        ],
      }),
    );
    expect(p.verificacion).toBe("OBSERVADA");
    expect(p.total).toBeLessThanOrEqual(49);
    expect(p.nivel).toBe("BAJO");
    expect(p.sugerencias[0]?.tipo).toBe("RIESGO");
  });

  it("reconoce la verificación manual del administrador", () => {
    const p = calcularPuntaje(
      entrada({
        documentos: [
          { tipo: "CEDULA", estado: "ATESTADO", scoreIa: 0.96 },
          { tipo: "ROL_DE_PAGOS", estado: "ATESTADO", scoreIa: 0.71, revisadoPorHumano: true },
        ],
      }),
    );
    expect(p.sugerencias.some((s) => s.mensaje.includes("verificó el rol de pagos manualmente"))).toBe(true);
  });

  it("premia el historial limpio y castiga la mora", () => {
    const limpio = calcularPuntaje(
      entrada({ historial: { ...SIN_HISTORIAL, contratos: 1, terminados: 1, pagosPuntuales: 12 } }),
    );
    expect(puntos(limpio, "historial")).toBe(15);
    const moroso = calcularPuntaje(
      entrada({ historial: { ...SIN_HISTORIAL, contratos: 2, enMora: 1, conDeuda: 1, pagosConMulta: 2 } }),
    );
    expect(puntos(moroso, "historial")).toBe(1);
    expect(moroso.sugerencias[0]).toEqual({
      tipo: "RIESGO",
      mensaje: "Tiene 1 contrato(s) en mora dentro de BEMANI.",
    });
    const multas = calcularPuntaje(
      entrada({ historial: { ...SIN_HISTORIAL, contratos: 1, pagosConMulta: 1 } }),
    );
    expect(multas.sugerencias.some((s) => s.tipo === "ADVERTENCIA")).toBe(true);
  });

  it("descuenta el ajuste por ocupantes, mascotas y fecha de ingreso", () => {
    const p = calcularPuntaje(entrada({ ocupantes: 5, mascotas: true, fechaIngreso: "2027-03-01" }));
    expect(puntos(p, "ajuste")).toBe(1);
    expect(p.componentes.find((c) => c.clave === "ajuste")?.detalle).toContain("excede la capacidad");
    expect(p.nivel).toBe("ALTO");
  });

  it("da MEDIO y BAJO con su sugerencia final", () => {
    const medio = calcularPuntaje(
      entrada({ ingresoDeclarado: 100_000n, ingresoVerificado: 100_000n, ocupantes: 4, mascotas: true }),
    );
    expect(medio.nivel).toBe("MEDIO");
    expect(medio.sugerencias.some((s) => s.mensaje.startsWith("Perfil aceptable con condiciones"))).toBe(
      true,
    );
    const bajo = calcularPuntaje(
      entrada({
        ingresoDeclarado: 120_000n,
        ingresoVerificado: 120_000n,
        historial: { ...SIN_HISTORIAL, contratos: 1, enMora: 1, conDeuda: 1 },
      }),
    );
    expect(bajo.nivel).toBe("BAJO");
    expect(bajo.sugerencias.some((s) => s.mensaje.startsWith("Puntaje bajo"))).toBe(true);
  });

  it("sin documentos no hay confianza de la IA y la verificación está pendiente", () => {
    const p = calcularPuntaje(entrada({ documentos: [], ingresoVerificado: undefined }));
    expect(p.verificacion).toBe("PENDIENTE");
    expect(puntos(p, "confianzaIa")).toBe(0);
    expect(puntos(p, "documentos")).toBe(0);
  });

  it("verificacionDe ordena de peor a mejor", () => {
    expect(verificacionDe(OBLIGATORIOS, [{ tipo: "CEDULA", estado: "REVOCADO" }])).toBe("OBSERVADA");
    expect(verificacionDe(OBLIGATORIOS, [{ tipo: "CEDULA", estado: "PROCESANDO" }])).toBe("EN_CURSO");
    expect(verificacionDe([], [])).toBe("COMPLETA");
    const revocado = calcularPuntaje(
      entrada({ documentos: [{ tipo: "CEDULA", estado: "REVOCADO" }, verificados[1] as DocumentoEvaluado] }),
    );
    expect(revocado.sugerencias.some((s) => s.mensaje.includes("Se revocó la atestación"))).toBe(true);
  });
});
