import { describe, expect, it } from "vitest";
import {
  aCentavos,
  aMonto,
  aplicarResultadoOperacion,
  autorizarGeneracion,
  calcularCalendario,
  deudaDisponible,
  exigirEstado,
  fechaDe,
  MAXIMO_PERIODOS,
  parametrosDecision,
  periodoEnMora,
  periodoSiguiente,
  type ResultadoOperacion,
  rolEnContrato,
  segundosDe,
  validarEnvio,
} from "../../../src/domain/contrato.js";
import { Conflicto, Prohibido, SolicitudInvalida } from "../../../src/domain/errores.js";
import type {
  Contrato,
  EstadoContrato,
  Expediente,
  OperacionContrato,
  ParametrosOperacion,
  Parte,
  RolParte,
} from "../../../src/domain/modelos.js";
import type { Principal, RolGobernanza } from "../../../src/domain/principal.js";

const T = new Date("2026-10-23T10:00:00Z");
const ARRENDADOR = `0x${"a".repeat(40)}` as const;
const ARRENDATARIO = `0x${"b".repeat(40)}` as const;
const TX = `0x${"7".repeat(64)}` as const;

const parte = (id: string, rol: RolParte): Parte => ({
  id,
  expedienteId: "exp-1",
  externalUserId: `usuario-${id}`,
  rol,
  direccion: `0x${"1".repeat(40)}`,
  creadoEn: T,
});

const expediente: Expediente = {
  id: "exp-1",
  externalPropertyId: "inmueble-1",
  estado: "APROBADO",
  politicaVersion: 1,
  creadoPor: "servicio:plataforma",
  claveEnvuelta: new Uint8Array(),
  creadoEn: T,
  actualizadoEn: T,
  partes: [parte("a", "ARRENDADOR"), parte("b", "ARRENDATARIO"), parte("c", "GARANTE")],
};

const usuario = (id: string, rol: RolGobernanza | null = null): Principal => ({
  tipo: "usuario",
  id,
  rol,
  mfa: false,
});

function contrato(estado: EstadoContrato = "ACTIVO", cambios: Partial<Contrato> = {}): Contrato {
  return {
    id: "contrato-1",
    expedienteId: "exp-1",
    estado,
    canon: 45_000n,
    deposito: 90_000n,
    inicio: "2026-07-01",
    fin: "2027-07-01",
    diaDePago: 5,
    calendario: calcularCalendario("2026-07-01", "2027-07-01", 5),
    politicaVersion: 1,
    diasGracia: 5,
    multaBps: 500,
    arrendador: ARRENDADOR,
    arrendatario: ARRENDATARIO,
    atestaciones: [],
    creadoPor: "usuario:a",
    ...(estado === "BORRADOR"
      ? {}
      : {
          arriendo: {
            leaseId: "1",
            txHash: TX,
            registradoEn: T,
            periodosPagados: 0,
            deuda: 0n,
            bloque: 10,
          },
        }),
    firmas: [],
    creadoEn: T,
    actualizadoEn: T,
    ...cambios,
  };
}

const operacion = (
  parametros: ParametrosOperacion,
  estado: OperacionContrato["estado"] = "ENVIADA",
): OperacionContrato => ({
  id: `op-${parametros.tipo}`,
  contratoId: "contrato-1",
  parametros,
  estado,
  solicitadaPor: "usuario:admin",
  creadaEn: T,
  actualizadaEn: T,
});

const ejecutada = (
  tipo: ResultadoOperacion["tipo"],
  cambios: Partial<Extract<ResultadoOperacion, { estado: "EJECUTADA" }>> = {},
): ResultadoOperacion => ({
  estado: "EJECUTADA",
  operacionId: `op-${tipo}`,
  contratoId: "contrato-1",
  tipo,
  ocurridoEn: new Date("2026-10-23T11:00:00Z"),
  leaseId: "1",
  txHash: TX,
  bloque: 20,
  efecto: {},
  arriendo: { estado: "ACTIVO", periodosPagados: 0, deuda: 0n },
  ...cambios,
});

const rechazada = (tipo: ResultadoOperacion["tipo"], detalle?: string): ResultadoOperacion => ({
  estado: "RECHAZADA",
  operacionId: `op-${tipo}`,
  contratoId: "contrato-1",
  tipo,
  ocurridoEn: new Date("2026-10-23T11:00:00Z"),
  motivo: "ADMINISTRADOR_NO_AUTORIZADO",
  ...(detalle ? { detalle, txHash: TX } : {}),
});

describe("montos y fechas", () => {
  it("convierte montos a centavos y de vuelta", () => {
    expect(aCentavos("450")).toBe(45_000n);
    expect(aCentavos("450.5")).toBe(45_050n);
    expect(aCentavos("0.07")).toBe(7n);
    expect(aMonto(45_050n)).toBe("450.50");
    expect(aMonto(7n)).toBe("0.07");
    expect(aMonto(0n)).toBe("0.00");
  });

  it("rechaza montos negativos, con más de dos decimales o de más de 15 dígitos", () => {
    for (const monto of ["-1", "1.005", "1234567890123456", "1e3", ""]) {
      expect(() => aCentavos(monto)).toThrow(SolicitudInvalida);
    }
  });

  it("usa las 00:00 UTC y rechaza fechas inexistentes", () => {
    expect(segundosDe("2026-10-05")).toBe(Date.UTC(2026, 9, 5) / 1000);
    expect(fechaDe(new Date("2026-10-05T23:59:59Z"))).toBe("2026-10-05");
    expect(() => segundosDe("2027-02-29")).toThrow(/Fecha inválida/);
    expect(() => segundosDe("2026-13-01")).toThrow(/Fecha inválida/);
    expect(() => segundosDe("hoy")).toThrow(/Fecha inválida/);
  });
});

describe("calendario de pagos", () => {
  it("vence en el mismo mes si el día de inicio no supera el día de pago", () => {
    expect(calcularCalendario("2026-07-01", "2026-10-01", 5)).toEqual([
      { periodo: "2026-07", vence: "2026-07-05" },
      { periodo: "2026-08", vence: "2026-08-05" },
      { periodo: "2026-09", vence: "2026-09-05" },
    ]);
  });

  it("vence en el mes siguiente si el día de inicio supera el día de pago", () => {
    expect(calcularCalendario("2026-07-15", "2026-10-15", 10)).toEqual([
      { periodo: "2026-07", vence: "2026-08-10" },
      { periodo: "2026-08", vence: "2026-09-10" },
      { periodo: "2026-09", vence: "2026-10-10" },
    ]);
  });

  it("ajusta el día de inicio al último día de los meses cortos", () => {
    const calendario = calcularCalendario("2027-01-31", "2027-05-31", 28);
    expect(calendario.map((v) => v.periodo)).toEqual(["2027-01", "2027-02", "2027-03", "2027-04"]);
    expect(calendario.map((v) => v.vence)).toEqual(["2027-02-28", "2027-03-28", "2027-04-28", "2027-05-28"]);
  });

  it("rechaza un plazo vacío, un vencimiento posterior al fin y más períodos de los admitidos", () => {
    expect(() => calcularCalendario("2026-07-01", "2026-07-01", 5)).toThrow(/fin debe ser posterior/);
    expect(() => calcularCalendario("2026-07-15", "2026-10-01", 10)).toThrow(
      /El período 2026-09 vencería el 2026-10-10, después del fin del contrato/,
    );
    expect(() => calcularCalendario("2000-01-01", "2060-01-02", 1)).toThrow(
      new RegExp(`más de ${MAXIMO_PERIODOS} períodos`),
    );
    expect(calcularCalendario("2000-01-01", "2050-01-01", 1)).toHaveLength(MAXIMO_PERIODOS);
  });
});

describe("permisos y estado del contrato", () => {
  it("generan el contrato el administrador y el arrendador", () => {
    expect(() => autorizarGeneracion(expediente, usuario("admin", "ADMIN"))).not.toThrow();
    expect(() => autorizarGeneracion(expediente, usuario("usuario-a"))).not.toThrow();
    expect(() => autorizarGeneracion(expediente, usuario("usuario-b"))).toThrow(Prohibido);
    expect(() =>
      autorizarGeneracion(expediente, { tipo: "servicio", id: "plataforma", scopes: ["expedientes:write"] }),
    ).toThrow(Prohibido);
  });

  it("solo el arrendador y el arrendatario tienen rol en el contrato", () => {
    expect(rolEnContrato(expediente, usuario("usuario-a"))).toBe("ARRENDADOR");
    expect(rolEnContrato(expediente, usuario("usuario-b"))).toBe("ARRENDATARIO");
    expect(rolEnContrato(expediente, usuario("usuario-c"))).toBeUndefined();
    expect(rolEnContrato(expediente, usuario("otro"))).toBeUndefined();
  });

  it("exige el estado y el registro on-chain", () => {
    expect(exigirEstado(contrato("FIRMADO"), ["FIRMADO"], "activarlo").leaseId).toBe("1");
    expect(() => exigirEstado(contrato("BORRADOR"), ["BORRADOR"], "firmarlo")).toThrow(Conflicto);
    expect(() => exigirEstado(contrato("ACTIVO"), ["FIRMADO"], "activarlo")).toThrow(
      "El contrato está ACTIVO: no se puede activarlo",
    );
  });
});

describe("validación antes de enviar al oráculo", () => {
  const pago = (periodo: number): ParametrosOperacion => ({
    tipo: "REGISTRAR_PAGO",
    periodo,
    monto: 45_000n,
    fechaPago: "2026-07-05",
  });
  const multa = (monto: bigint): ParametrosOperacion => ({
    tipo: "LIQUIDAR_DEUDA",
    monto,
    fechaPago: "2026-10-01",
  });

  it("registra los períodos en orden, contando los pagos ya enviados", () => {
    const c = contrato("ACTIVO");
    expect(() => validarEnvio(c, pago(0), [], T)).not.toThrow();
    expect(() => validarEnvio(c, pago(1), [], T)).toThrow(
      "Los períodos se registran en orden: el siguiente es 2026-07",
    );
    const enVuelo = [operacion(pago(0))];
    expect(periodoSiguiente(c, enVuelo)).toBe(1);
    expect(() => validarEnvio(c, pago(1), enVuelo, T)).not.toThrow();
    expect(periodoSiguiente(c, [operacion(pago(0), "PENDIENTE_APROBACION")])).toBe(0);
  });

  it("indica que no quedan períodos cuando el calendario está pagado", () => {
    const pagado = contrato("ACTIVO", {
      arriendo: { leaseId: "1", txHash: TX, registradoEn: T, periodosPagados: 12, deuda: 0n, bloque: 1 },
    });
    expect(() => validarEnvio(pagado, pago(12), [], T)).toThrow(
      "Todos los períodos del calendario están pagados",
    );
    expect(() => validarEnvio(pagado, pago(11), [], T)).toThrow("el siguiente es ninguno");
  });

  it("no liquida más deuda de la vigente, descontando los pagos de multas enviados", () => {
    const conDeuda = contrato("EN_MORA", {
      arriendo: { leaseId: "1", txHash: TX, registradoEn: T, periodosPagados: 1, deuda: 2_250n, bloque: 1 },
    });
    expect(() => validarEnvio(conDeuda, multa(2_250n), [], T)).not.toThrow();
    const enVuelo = [operacion(multa(1_000n)), operacion(multa(500n), "EJECUTADA")];
    expect(deudaDisponible(conDeuda, enVuelo)).toBe(1_250n);
    expect(() => validarEnvio(conDeuda, multa(1_251n), enVuelo, T)).toThrow(
      "El monto supera la deuda por multas vigente (12.50 USD)",
    );
    expect(() => validarEnvio(contrato("FIRMADO"), multa(1n), [], T)).toThrow(Conflicto);
  });

  it("termina por fin de plazo solo desde la fecha de fin", () => {
    const terminar: ParametrosOperacion = { tipo: "TERMINAR", motivo: "FIN_DE_PLAZO" };
    expect(() => validarEnvio(contrato(), terminar, [], T)).toThrow("El plazo termina el 2027-07-01");
    expect(() => validarEnvio(contrato(), terminar, [], new Date("2027-07-01T00:00:00Z"))).not.toThrow();
    expect(() =>
      validarEnvio(contrato(), { tipo: "TERMINAR", motivo: "MUTUO_ACUERDO" }, [], T),
    ).not.toThrow();
    expect(() => validarEnvio(contrato("TERMINADO"), terminar, [], T)).toThrow(Conflicto);
  });

  it("activa solo un contrato FIRMADO y no valida operaciones sin decisión", () => {
    const activar: ParametrosOperacion = { tipo: "ACTIVAR", fechaRecepcion: "2026-07-01", referencia: "R-1" };
    expect(() => validarEnvio(contrato("FIRMADO"), activar, [], T)).not.toThrow();
    expect(() => validarEnvio(contrato("VALIDADO"), activar, [], T)).toThrow(Conflicto);
    expect(() => validarEnvio(contrato(), { tipo: "MARCAR_MORA", periodo: 0 }, [], T)).toThrow(
      "MARCAR_MORA no lleva decisión del administrador",
    );
  });

  it("traduce los parámetros que firma el administrador", () => {
    expect(parametrosDecision({ tipo: "ACTIVAR", fechaRecepcion: "2026-07-01", referencia: "R" })).toEqual({
      operacion: "ACTIVAR",
    });
    expect(parametrosDecision(pago(0))).toEqual({
      operacion: "REGISTRAR_PAGO",
      periodo: 0,
      pagadoEn: Date.UTC(2026, 6, 5) / 1000,
    });
    expect(parametrosDecision(multa(1_250n))).toEqual({ operacion: "LIQUIDAR_DEUDA", monto: 1_250n });
    expect(parametrosDecision({ tipo: "TERMINAR", motivo: "INCUMPLIMIENTO" })).toEqual({
      operacion: "TERMINAR",
      motivo: "INCUMPLIMIENTO",
    });
    expect(() => parametrosDecision({ tipo: "FIRMAR", rol: "ARRENDADOR" })).toThrow(/no lleva decisión/);
  });
});

describe("resultados del oráculo", () => {
  it("registra el arriendo al ejecutarse CREAR y quita el rechazo anterior", () => {
    const borrador = contrato("BORRADOR", { motivoRechazo: "INVALID_TERMS" });
    const aplicado = aplicarResultadoOperacion(
      borrador,
      operacion({ tipo: "CREAR" }, "RECHAZADA"),
      ejecutada("CREAR", { leaseId: "7", arriendo: { estado: "VALIDADO", periodosPagados: 0, deuda: 0n } }),
    );
    expect(aplicado?.evento).toBe("contrato.validado");
    expect(aplicado?.contrato.estado).toBe("VALIDADO");
    expect(aplicado?.contrato.motivoRechazo).toBeUndefined();
    expect(aplicado?.contrato.arriendo).toMatchObject({ leaseId: "7", txHash: TX, bloque: 20 });
    expect(aplicado?.operacion).toMatchObject({ estado: "EJECUTADA", txHash: TX, bloque: 20 });
    expect(aplicado?.operacion.motivoRechazo).toBeUndefined();
  });

  it("deja el borrador con el motivo cuando el oráculo rechaza CREAR", () => {
    const aplicado = aplicarResultadoOperacion(
      contrato("BORRADOR"),
      operacion({ tipo: "CREAR" }),
      rechazada("CREAR", "fin anterior al inicio"),
    );
    expect(aplicado?.contrato.motivoRechazo).toBe("ADMINISTRADOR_NO_AUTORIZADO: fin anterior al inicio");
    expect(aplicado?.operacion).toMatchObject({ estado: "RECHAZADA", txHash: TX });
    expect(aplicado?.evento).toBeUndefined();
  });

  it("guarda el rechazo de otras operaciones sin tocar el contrato", () => {
    const activo = contrato("ACTIVO");
    const pago: ParametrosOperacion = {
      tipo: "REGISTRAR_PAGO",
      periodo: 0,
      monto: 1n,
      fechaPago: "2026-07-05",
    };
    const aplicado = aplicarResultadoOperacion(activo, operacion(pago), rechazada("REGISTRAR_PAGO"));
    expect(aplicado?.contrato).toBe(activo);
    expect(aplicado?.operacion).toMatchObject({
      estado: "RECHAZADA",
      motivoRechazo: "ADMINISTRADOR_NO_AUTORIZADO",
    });
    expect(aplicado?.operacion.txHash).toBeUndefined();
  });

  it("es idempotente: lo ejecutado prevalece y un rechazo tardío no cambia nada", () => {
    const op = operacion({ tipo: "ACTIVAR", fechaRecepcion: "2026-07-01", referencia: "R" }, "EJECUTADA");
    expect(aplicarResultadoOperacion(contrato("ACTIVO"), op, rechazada("ACTIVAR"))).toBeNull();
    expect(aplicarResultadoOperacion(contrato("ACTIVO"), op, ejecutada("ACTIVAR"))).toBeNull();
    const pendiente = { ...op, estado: "PENDIENTE_APROBACION" as const };
    expect(aplicarResultadoOperacion(contrato("FIRMADO"), pendiente, ejecutada("ACTIVAR"))).toBeNull();
  });

  it("ignora resultados de otro contrato o de otro tipo", () => {
    const op = operacion({ tipo: "MARCAR_MORA", periodo: 0 });
    expect(aplicarResultadoOperacion(contrato(), op, ejecutada("ACTIVAR"))).toBeNull();
    expect(
      aplicarResultadoOperacion(contrato(), op, { ...ejecutada("MARCAR_MORA"), contratoId: "otro" }),
    ).toBeNull();
  });

  it("solo toma el estado del arriendo de un bloque igual o posterior al aplicado", () => {
    const op = operacion({ tipo: "MARCAR_MORA", periodo: 0 });
    const viejo = aplicarResultadoOperacion(
      contrato("ACTIVO", {
        arriendo: { leaseId: "1", txHash: TX, registradoEn: T, periodosPagados: 1, deuda: 0n, bloque: 30 },
      }),
      op,
      ejecutada("MARCAR_MORA", { arriendo: { estado: "EN_MORA", periodosPagados: 0, deuda: 0n } }),
    );
    expect(viejo?.contrato.estado).toBe("ACTIVO");
    expect(viejo?.contrato.arriendo?.periodosPagados).toBe(1);
    expect(viejo?.operacion.estado).toBe("EJECUTADA");
    expect(viejo?.evento).toBe("contrato.en_mora");
  });

  it("agrega cada firma una vez y notifica cuando el contrato queda FIRMADO", () => {
    const firmaArrendador = aplicarResultadoOperacion(
      contrato("VALIDADO"),
      operacion({ tipo: "FIRMAR", rol: "ARRENDADOR" }),
      ejecutada("FIRMAR", { arriendo: { estado: "VALIDADO", periodosPagados: 0, deuda: 0n } }),
    );
    expect(firmaArrendador?.evento).toBeUndefined();
    expect(firmaArrendador?.contrato.firmas).toEqual([
      { rol: "ARRENDADOR", firmante: ARRENDADOR, txHash: TX, firmadoEn: new Date("2026-10-23T11:00:00Z") },
    ]);

    const conFirma = firmaArrendador?.contrato as Contrato;
    const firmante = `0x${"c".repeat(40)}` as const;
    const firmaArrendatario = aplicarResultadoOperacion(
      conFirma,
      operacion({ tipo: "FIRMAR", rol: "ARRENDATARIO" }),
      ejecutada("FIRMAR", {
        bloque: 21,
        efecto: { firmante },
        arriendo: { estado: "FIRMADO", periodosPagados: 0, deuda: 0n },
      }),
    );
    expect(firmaArrendatario?.evento).toBe("contrato.firmado");
    expect(firmaArrendatario?.contrato.estado).toBe("FIRMADO");
    expect(firmaArrendatario?.contrato.firmas.map((f) => [f.rol, f.firmante])).toEqual([
      ["ARRENDADOR", ARRENDADOR],
      ["ARRENDATARIO", firmante],
    ]);

    const repetida = aplicarResultadoOperacion(
      conFirma,
      operacion({ tipo: "FIRMAR", rol: "ARRENDADOR" }, "RECHAZADA"),
      ejecutada("FIRMAR", { arriendo: { estado: "VALIDADO", periodosPagados: 0, deuda: 0n } }),
    );
    expect(repetida?.contrato.firmas).toHaveLength(1);
  });

  it("toma pagos, deuda y autorizador del resultado", () => {
    const pago: ParametrosOperacion = {
      tipo: "REGISTRAR_PAGO",
      periodo: 0,
      monto: 45_000n,
      fechaPago: "2026-07-12",
    };
    const autorizador = `0x${"d".repeat(40)}` as const;
    const aplicado = aplicarResultadoOperacion(
      contrato("ACTIVO"),
      operacion(pago),
      ejecutada("REGISTRAR_PAGO", {
        autorizador,
        efecto: { periodo: 0, multa: 2_250n },
        arriendo: { estado: "ACTIVO", periodosPagados: 1, deuda: 2_250n },
      }),
    );
    expect(aplicado?.evento).toBe("pago.registrado");
    expect(aplicado?.operacion).toMatchObject({ autorizador, efecto: { periodo: 0, multa: 2_250n } });
    expect(aplicado?.contrato.arriendo).toMatchObject({ periodosPagados: 1, deuda: 2_250n, bloque: 20 });
  });
});

describe("vigilancia de mora", () => {
  const conPagos = (periodosPagados: number, estado: EstadoContrato = "ACTIVO") =>
    contrato(estado, {
      arriendo: { leaseId: "1", txHash: TX, registradoEn: T, periodosPagados, deuda: 0n, bloque: 1 },
    });

  it("marca el período pendiente cuando termina el último día de gracia", () => {
    // Período 2026-08 vence el 2026-08-05; con 5 días de gracia, un pago del 10 todavía llega a tiempo.
    expect(periodoEnMora(conPagos(1), new Date("2026-08-10T23:59:59Z"))).toBeUndefined();
    expect(periodoEnMora(conPagos(1), new Date("2026-08-11T00:00:00Z"))).toBe(1);
  });

  it("no vigila contratos que no están ACTIVO ni calendarios pagados", () => {
    const despues = new Date("2028-01-01T00:00:00Z");
    expect(periodoEnMora(conPagos(1, "EN_MORA"), despues)).toBeUndefined();
    expect(periodoEnMora(contrato("BORRADOR"), despues)).toBeUndefined();
    expect(periodoEnMora(conPagos(12), despues)).toBeUndefined();
  });
});
