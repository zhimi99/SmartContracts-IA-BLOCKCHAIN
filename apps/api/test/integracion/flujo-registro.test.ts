import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ContratoVista, ExpedienteVista } from "../../src/application/vistas.js";
import type { TipoDocumento } from "../../src/domain/modelos.js";
import { EntornoApi, pdf } from "../apoyo/entorno-api.js";
import { hasta } from "../apoyo/esperar.js";
import type { Usuario } from "../apoyo/supabase-simulado.js";

/**
 * El módulo con su configuración por defecto (ADR 0030): la cadena registra el contrato aprobado y su ciclo de
 * vida, sin pagos, mora ni multas.
 */
let e: EntornoApi;
let admin: Usuario;

const hoy = new Date();
const fecha = (instante: Date | number) => new Date(instante).toISOString().slice(0, 10);
const delMes = (meses: number, dia = 1) =>
  fecha(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() + meses, dia));
const usd = (monto: string) => ({ monto, moneda: "USD" as const });
const TERMINOS = {
  canonMensual: usd("450.00"),
  deposito: usd("900.00"),
  inicio: delMes(-3),
  fin: delMes(9),
  diaDePago: 5,
};

beforeAll(async () => {
  e = await EntornoApi.iniciar();
  admin = await e.administrador();
});

afterAll(async () => {
  await e?.cerrar();
});

async function contrato(id: string): Promise<ContratoVista> {
  const r = await e.llamar<ContratoVista>({
    metodo: "GET",
    ruta: `/v1/contratos/${id}`,
    token: admin.token,
    operacion: "obtenerContrato",
  });
  expect(r.codigo).toBe(200);
  return r.cuerpo;
}

function contratoEn(id: string, estado: ContratoVista["estado"]) {
  return hasta(
    async () => {
      const c = await contrato(id);
      return c.estado === estado ? c : undefined;
    },
    { descripcion: `contrato ${estado}` },
  );
}

/** Expediente APROBADO con los documentos obligatorios de ambas partes atestados. */
async function expedienteAprobado() {
  const arrendador = await e.supabase.usuario("ARRENDADOR");
  const arrendatario = await e.supabase.usuario("ARRENDATARIO");
  const creado = await e.llamar<ExpedienteVista>({
    metodo: "POST",
    ruta: "/v1/expedientes",
    token: arrendador.token,
    cuerpo: { externalPropertyId: `inmueble-${randomUUID()}` },
  });
  const id = creado.cuerpo.id;
  await e.llamar({
    metodo: "POST",
    ruta: `/v1/expedientes/${id}/partes`,
    token: arrendador.token,
    cuerpo: { externalUserId: arrendatario.id, rol: "ARRENDATARIO" },
  });
  const documentos: [Usuario, TipoDocumento][] = [
    [arrendador, "CEDULA"],
    [arrendador, "CERTIFICADO_PROPIEDAD"],
    [arrendatario, "CEDULA"],
    [arrendatario, "ROL_DE_PAGOS"],
  ];
  for (const [usuario, tipo] of documentos) {
    await e.llamar({
      metodo: "POST",
      ruta: `/v1/expedientes/${id}/documentos`,
      token: usuario.token,
      formulario: { campos: { tipo }, archivo: pdf() },
    });
  }
  await hasta(
    async () => {
      const r = await e.llamar<ExpedienteVista>({
        metodo: "GET",
        ruta: `/v1/expedientes/${id}`,
        token: admin.token,
      });
      return r.cuerpo.estado === "APROBADO" ? r.cuerpo : undefined;
    },
    { descripcion: "expediente APROBADO" },
  );
  return { id, arrendador, arrendatario };
}

/** Genera el contrato, lo firman las dos partes y el administrador lo activa. */
async function contratoActivo(caso: Awaited<ReturnType<typeof expedienteAprobado>>): Promise<string> {
  const generado = await e.llamar<ContratoVista>({
    metodo: "POST",
    ruta: `/v1/expedientes/${caso.id}/contrato`,
    token: caso.arrendador.token,
    cuerpo: TERMINOS,
    operacion: "generarContrato",
  });
  expect(generado.codigo).toBe(201);
  const id = generado.cuerpo.id;
  const validado = await contratoEn(id, "VALIDADO");
  expect(validado.pagosHabilitados).toBe(false);
  expect(validado.onChain?.tokenId).toBeTruthy();

  for (const parte of [caso.arrendador, caso.arrendatario]) {
    const r = await e.llamar({
      metodo: "POST",
      ruta: `/v1/contratos/${id}/firmas`,
      token: parte.token,
      cuerpo: { aceptaTerminos: true },
      operacion: "firmarContrato",
    });
    expect(r.codigo).toBe(202);
  }
  await contratoEn(id, "FIRMADO");

  const activacion = await e.llamar({
    metodo: "POST",
    ruta: `/v1/contratos/${id}/activacion`,
    token: admin.token,
    cuerpo: { fechaRecepcion: fecha(hoy), referenciaExterna: "ACTA-ENTREGA-0001" },
    operacion: "activarContrato",
  });
  expect(activacion.codigo).toBe(202);
  await contratoEn(id, "ACTIVO");
  return id;
}

describe("cadena como registro de contratos (ADR 0030)", () => {
  let id: string;
  let caso: Awaited<ReturnType<typeof expedienteAprobado>>;

  beforeAll(async () => {
    caso = await expedienteAprobado();
    id = await contratoActivo(caso);
  });

  it("no vigila la mora aunque el período pendiente ya venció", async () => {
    // El contrato empezó hace tres meses: con el módulo de pagos, el vigilante marcaría la mora.
    await e.api.vigilanteMora.ejecutar();
    expect(e.oraculo.operaciones.some((o) => o.operacion === "MARCAR_MORA")).toBe(false);
    expect((await contrato(id)).estado).toBe("ACTIVO");
  });
  it("responde 409 pagos-deshabilitados a pagos y multas, y no los envía al oráculo", async () => {
    const pago = await e.llamar({
      metodo: "POST",
      ruta: `/v1/contratos/${id}/pagos`,
      token: caso.arrendatario.token,
      cuerpo: {
        periodo: (await contrato(id)).calendario[0]?.periodo,
        monto: usd("450.00"),
        fechaPago: fecha(hoy),
      },
      operacion: "registrarPago",
    });
    expect(pago.codigo).toBe(409);
    expect(pago.cuerpo).toMatchObject({ type: expect.stringMatching(/\/pagos-deshabilitados$/) });

    const multa = await e.llamar({
      metodo: "POST",
      ruta: `/v1/contratos/${id}/pagos-multa`,
      token: admin.token,
      cuerpo: { monto: usd("10.00"), fechaPago: fecha(hoy) },
      operacion: "registrarPagoMulta",
    });
    expect(multa.codigo).toBe(409);
    expect(multa.cuerpo).toMatchObject({ type: expect.stringMatching(/\/pagos-deshabilitados$/) });

    const pagos = await e.llamar<{ items: unknown[] }>({
      metodo: "GET",
      ruta: `/v1/contratos/${id}/pagos`,
      token: admin.token,
      operacion: "listarPagos",
    });
    expect(pagos.cuerpo.items).toEqual([]);
    expect(e.oraculo.operaciones.some((o) => o.contratoId === id && o.operacion === "REGISTRAR_PAGO")).toBe(
      false,
    );
  });

  it("registra la terminación sin liquidar nada", async () => {
    const terminacion = await e.llamar({
      metodo: "POST",
      ruta: `/v1/contratos/${id}/terminacion`,
      token: admin.token,
      cuerpo: { motivo: "MUTUO_ACUERDO" },
      operacion: "terminarContrato",
    });
    expect(terminacion.codigo).toBe(202);
    await contratoEn(id, "TERMINADO");
    expect(e.oraculo.operaciones.filter((o) => o.contratoId === id).map((o) => o.operacion)).toEqual([
      "CREAR",
      "FIRMAR",
      "FIRMAR",
      "ACTIVAR",
      "TERMINAR",
    ]);
  });
});
