import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ContratoVista, ExpedienteVista, PagoVista, ParteVista } from "../../src/application/vistas.js";
import type { TipoDocumento } from "../../src/domain/modelos.js";
import { EntornoApi, LEASE_MANAGER, PLATAFORMA, pdf } from "../apoyo/entorno-api.js";
import { hasta } from "../apoyo/esperar.js";
import type { Usuario } from "../apoyo/supabase-simulado.js";

let e: EntornoApi;
let admin: Usuario;
let auditor: Usuario;

const DIA = 86_400_000;
const hoy = new Date();
const fecha = (instante: Date | number) => new Date(instante).toISOString().slice(0, 10);
/** Día `dia` del mes que está `meses` meses después del actual (negativo: antes). */
const delMes = (meses: number, dia = 1) =>
  fecha(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() + meses, dia));
const segundos = (dia: string) => Date.parse(`${dia}T00:00:00Z`) / 1000;
const usd = (monto: string) => ({ monto, moneda: "USD" as const });

/** Términos con el inicio tres meses atrás: los primeros períodos ya vencieron. */
const TERMINOS = {
  canonMensual: usd("450.00"),
  deposito: usd("900.00"),
  inicio: delMes(-3),
  fin: delMes(9),
  diaDePago: 5,
};

beforeAll(async () => {
  // El ciclo de vida completo recorre pagos, mora y multas (ADR 0030); el registro sin pagos está en
  // flujo-registro.test.ts.
  e = await EntornoApi.iniciar({ API_PAGOS_HABILITADOS: "true" });
  admin = await e.administrador();
  auditor = await e.supabase.usuario("AUDITOR");
  const token = await e.llamar<{ access_token: string }>({
    metodo: "POST",
    ruta: "/v1/oauth/token",
    clave: null,
    cabeceras: { "content-type": "application/x-www-form-urlencoded" },
    cuerpo: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: PLATAFORMA.clienteId,
      client_secret: PLATAFORMA.secreto,
    }).toString(),
  });
  const r = await e.llamar({
    metodo: "POST",
    ruta: "/v1/webhooks",
    token: token.cuerpo.access_token,
    cuerpo: {
      url: e.receptor.url,
      eventos: [
        "contrato.validado",
        "contrato.firmado",
        "contrato.activo",
        "pago.registrado",
        "contrato.en_mora",
        "contrato.terminado",
      ],
    },
    operacion: "suscribirWebhook",
  });
  expect(r.codigo).toBe(201);
});

afterAll(async () => {
  await e?.cerrar();
});

interface Caso {
  readonly expediente: ExpedienteVista;
  readonly arrendador: Usuario;
  readonly arrendatario: Usuario;
  readonly partes: { readonly arrendador: ParteVista; readonly arrendatario: ParteVista };
}

/** Expediente APROBADO: arrendador y arrendatario con sus documentos obligatorios atestados. */
async function expedienteAprobado(): Promise<Caso> {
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
  const subir = (usuario: Usuario, tipo: TipoDocumento) =>
    e.llamar({
      metodo: "POST",
      ruta: `/v1/expedientes/${id}/documentos`,
      token: usuario.token,
      formulario: { campos: { tipo }, archivo: pdf() },
    });
  await subir(arrendador, "CEDULA");
  await subir(arrendador, "CERTIFICADO_PROPIEDAD");
  await subir(arrendatario, "CEDULA");
  await subir(arrendatario, "ROL_DE_PAGOS");
  const expediente = await hasta(async () => {
    const r = await leerExpediente(id, arrendador);
    return r.estado === "APROBADO" ? r : undefined;
  });
  const parte = (rol: string) => expediente.partes.find((p) => p.rol === rol) as ParteVista;
  return {
    expediente,
    arrendador,
    arrendatario,
    partes: { arrendador: parte("ARRENDADOR"), arrendatario: parte("ARRENDATARIO") },
  };
}

async function leerExpediente(id: string, usuario: Usuario): Promise<ExpedienteVista> {
  const r = await e.llamar<ExpedienteVista>({
    metodo: "GET",
    ruta: `/v1/expedientes/${id}`,
    token: usuario.token,
    operacion: "obtenerExpediente",
  });
  expect(r.codigo).toBe(200);
  return r.cuerpo;
}

async function generar(caso: Caso, terminos: Record<string, unknown> = TERMINOS) {
  return e.llamar<ContratoVista>({
    metodo: "POST",
    ruta: `/v1/expedientes/${caso.expediente.id}/contrato`,
    token: caso.arrendador.token,
    cuerpo: terminos,
    operacion: "generarContrato",
  });
}

async function contrato(id: string, usuario: Usuario = admin): Promise<ContratoVista> {
  const r = await e.llamar<ContratoVista>({
    metodo: "GET",
    ruta: `/v1/contratos/${id}`,
    token: usuario.token,
    operacion: "obtenerContrato",
  });
  expect(r.codigo).toBe(200);
  return r.cuerpo;
}

/** Espera a que el contrato cumpla la condición. */
function contratoCuando(id: string, condicion: (c: ContratoVista) => boolean, descripcion: string) {
  return hasta(
    async () => {
      const c = await contrato(id);
      return condicion(c) ? c : undefined;
    },
    { descripcion },
  );
}

async function pagos(id: string, usuario: Usuario = admin): Promise<PagoVista[]> {
  const r = await e.llamar<{ items: PagoVista[] }>({
    metodo: "GET",
    ruta: `/v1/contratos/${id}/pagos`,
    token: usuario.token,
    operacion: "listarPagos",
  });
  expect(r.codigo).toBe(200);
  return r.cuerpo.items;
}

function pagoCuando(contratoId: string, pagoId: string, estado: PagoVista["estado"]) {
  return hasta(async () => (await pagos(contratoId)).find((p) => p.id === pagoId && p.estado === estado), {
    descripcion: `pago ${pagoId} en ${estado}`,
  });
}

function firmar(contratoId: string, usuario: Usuario) {
  return e.llamar<ContratoVista>({
    metodo: "POST",
    ruta: `/v1/contratos/${contratoId}/firmas`,
    token: usuario.token,
    cuerpo: { aceptaTerminos: true },
    operacion: "firmarContrato",
  });
}

function pagar(contratoId: string, usuario: Usuario, cuerpo: Record<string, unknown>) {
  return e.llamar<PagoVista>({
    metodo: "POST",
    ruta: `/v1/contratos/${contratoId}/pagos`,
    token: usuario.token,
    cuerpo,
    operacion: "registrarPago",
  });
}

function decidir(solicitudId: string, usuario: Usuario, decision: "APROBADO" | "RECHAZADO", motivo: string) {
  return e.llamar<ContratoVista>({
    metodo: "POST",
    ruta: `/v1/solicitudes/${solicitudId}/decision`,
    token: usuario.token,
    cuerpo: { decision, motivo },
    operacion: "decidirSolicitud",
  });
}

describe("generación del contrato", () => {
  let caso: Caso;

  beforeAll(async () => {
    caso = await expedienteAprobado();
  });

  it("exige el expediente APROBADO y lo permite solo al arrendador o a un administrador", async () => {
    const abierto = await e.llamar<ExpedienteVista>({
      metodo: "POST",
      ruta: "/v1/expedientes",
      token: caso.arrendador.token,
      cuerpo: { externalPropertyId: `inmueble-${randomUUID()}` },
    });
    const r = await e.llamar({
      metodo: "POST",
      ruta: `/v1/expedientes/${abierto.cuerpo.id}/contrato`,
      token: caso.arrendador.token,
      cuerpo: TERMINOS,
      operacion: "generarContrato",
    });
    expect(r.codigo).toBe(409);

    const ajeno = await e.llamar({
      metodo: "POST",
      ruta: `/v1/expedientes/${caso.expediente.id}/contrato`,
      token: caso.arrendatario.token,
      cuerpo: TERMINOS,
      operacion: "generarContrato",
    });
    expect(ajeno.codigo).toBe(403);
    const inexistente = await e.llamar({
      metodo: "POST",
      ruta: `/v1/expedientes/${randomUUID()}/contrato`,
      token: admin.token,
      cuerpo: TERMINOS,
      operacion: "generarContrato",
    });
    expect(inexistente.codigo).toBe(404);
  });

  it("rechaza términos que el calendario o el LeaseManager no admiten", async () => {
    const casos: [Record<string, unknown>, RegExp][] = [
      [{ ...TERMINOS, canonMensual: usd("0") }, /canon mensual debe ser mayor que cero/],
      [{ ...TERMINOS, fin: TERMINOS.inicio }, /fin debe ser posterior/],
      [{ ...TERMINOS, inicio: "2027-02-30" }, /inicio must match format/],
      [{ ...TERMINOS, fin: delMes(8, 3), diaDePago: 20 }, /después del fin del contrato/],
      [{ ...TERMINOS, canonMensual: usd("1234567890123456") }, /Monto fuera de rango/],
      [{ ...TERMINOS, diaDePago: 31 }, /diaDePago/],
    ];
    for (const [terminos, mensaje] of casos) {
      const r = await generar(caso, terminos);
      expect(r.codigo, JSON.stringify(terminos)).toBe(400);
      expect(JSON.stringify(r.cuerpo)).toMatch(mensaje);
    }
  });

  it("genera el BORRADOR con el calendario y lo registra on-chain con las atestaciones de ambas partes", async () => {
    const r = await generar(caso);
    expect(r.codigo).toBe(201);
    const c = r.cuerpo;
    expect(c).toMatchObject({
      expedienteId: caso.expediente.id,
      estado: "BORRADOR",
      canonMensual: usd("450.00"),
      deposito: usd("900.00"),
      diaDePago: 5,
      politicaVersion: 1,
      onChain: null,
      firmas: [],
      solicitudesPendientes: [],
    });
    expect(c.calendario).toHaveLength(12);
    expect(c.calendario[0]).toEqual({ periodo: TERMINOS.inicio.slice(0, 7), vence: delMes(-3, 5) });
    expect(c.calendario[11]).toEqual({ periodo: delMes(8).slice(0, 7), vence: delMes(8, 5) });
    expect((await leerExpediente(caso.expediente.id, caso.arrendador)).contratoId).toBe(c.id);

    // El oráculo recibe montos en centavos, fechas en segundos y solo las direcciones custodiadas.
    const crear = await hasta(async () =>
      e.oraculo.operaciones.find((o) => o.contratoId === c.id && o.operacion === "CREAR"),
    );
    expect(crear.parametros.terminos).toEqual({
      arrendador: caso.partes.arrendador.direccion,
      arrendatario: caso.partes.arrendatario.direccion,
      canon: "45000",
      deposito: "90000",
      inicio: segundos(TERMINOS.inicio),
      fin: segundos(TERMINOS.fin),
      periodos: 12,
      diasGracia: 5,
      multaBps: 500,
      versionPolitica: 1,
    });
    expect(crear.parametros.calendario).toEqual(c.calendario.map((v) => segundos(v.vence)));
    expect(crear.parametros.atestaciones).toHaveLength(4);
    expect(crear.decisionAdministrador).toBeUndefined();

    const validado = await contratoCuando(c.id, (x) => x.estado === "VALIDADO", "contrato VALIDADO");
    expect(validado.onChain).toMatchObject({
      leaseAddress: LEASE_MANAGER,
      tokenId: e.oraculo.arriendos.get(c.id)?.leaseId,
      periodosPagados: 0,
      deuda: usd("0.00"),
    });
    expect(validado.onChain?.explorerUrl).toBe(`http://explorador.local/tx/${validado.onChain?.txHash}`);
    await e.receptor.esperar("contrato.validado", c.id);
    expect((await leerExpediente(caso.expediente.id, caso.arrendador)).estado).toBe("CONTRATADO");

    const otra = await generar(caso);
    expect(otra.codigo).toBe(409);
  });

  it("deja el BORRADOR con el motivo si el oráculo rechaza el registro, y admite generarlo otra vez", async () => {
    const otro = await expedienteAprobado();
    e.oraculo.rechazarProximo("TRANSACCION_REVERTIDA");
    const primero = await generar(otro);
    expect(primero.codigo).toBe(201);
    const rechazado = await contratoCuando(
      primero.cuerpo.id,
      (c) => c.motivoRechazo !== undefined,
      "rechazo del registro",
    );
    expect(rechazado).toMatchObject({
      estado: "BORRADOR",
      motivoRechazo: "TRANSACCION_REVERTIDA: Rechazo simulado",
    });

    const segundo = await generar(otro, { ...TERMINOS, canonMensual: usd("500") });
    expect(segundo.codigo).toBe(201);
    expect(segundo.cuerpo.id).toBe(primero.cuerpo.id);
    expect(segundo.cuerpo.motivoRechazo).toBeUndefined();
    const validado = await contratoCuando(segundo.cuerpo.id, (c) => c.estado === "VALIDADO", "VALIDADO");
    expect(validado.canonMensual).toEqual(usd("500.00"));
  });
});

describe("ciclo de vida del arriendo", () => {
  let caso: Caso;
  let id: string;

  beforeAll(async () => {
    caso = await expedienteAprobado();
    id = (await generar(caso)).cuerpo.id;
    await contratoCuando(id, (c) => c.estado === "VALIDADO", "contrato VALIDADO");
  });

  it("lo leen las partes, el administrador y el auditor; nadie más", async () => {
    expect((await contrato(id, caso.arrendatario)).id).toBe(id);
    expect((await contrato(id, auditor)).id).toBe(id);
    const extrano = await e.supabase.usuario("ARRENDATARIO");
    for (const ruta of [`/v1/contratos/${id}`, `/v1/contratos/${id}/pagos`]) {
      const r = await e.llamar({ metodo: "GET", ruta, token: extrano.token });
      expect(r.codigo).toBe(403);
    }
    const r = await e.llamar({
      metodo: "GET",
      ruta: `/v1/contratos/${randomUUID()}`,
      token: admin.token,
      operacion: "obtenerContrato",
    });
    expect(r.codigo).toBe(404);
  });

  it("registra la firma de cada parte con su cuenta custodiada y notifica cuando firman las dos", async () => {
    const garante = await e.supabase.usuario("ARRENDATARIO");
    expect((await firmar(id, garante)).codigo).toBe(403);
    expect((await firmar(id, admin)).codigo).toBe(403);

    const r = await firmar(id, caso.arrendador);
    expect(r.codigo).toBe(202);
    const unaFirma = await contratoCuando(id, (c) => c.firmas.length === 1, "firma del arrendador");
    expect(unaFirma.estado).toBe("VALIDADO");
    expect(unaFirma.firmas[0]?.rol).toBe("ARRENDADOR");
    expect(e.receptor.de("contrato.firmado", id)).toHaveLength(0);
    expect((await firmar(id, caso.arrendador)).codigo).toBe(409);

    // El oráculo simulado recupera la LeaseSignature con el dominio del LeaseManager: es la cuenta de la parte.
    const firma = e.oraculo.operaciones.find((o) => o.contratoId === id && o.operacion === "FIRMAR");
    expect(firma?.parametros.firmante).toBe(caso.partes.arrendador.direccion);

    expect((await firmar(id, caso.arrendatario)).codigo).toBe(202);
    const firmado = await contratoCuando(id, (c) => c.estado === "FIRMADO", "contrato FIRMADO");
    expect(firmado.firmas.map((f) => f.rol).sort()).toEqual(["ARRENDADOR", "ARRENDATARIO"]);
    await e.receptor.esperar("contrato.firmado", id);
    expect(e.receptor.de("contrato.firmado", id)).toHaveLength(1);
  });

  it("activa el arriendo con la confirmación del depósito firmada por el administrador", async () => {
    const cuerpo = { fechaRecepcion: fecha(hoy), referenciaExterna: "TRF-2026-0001" };
    const parte = await e.llamar({
      metodo: "POST",
      ruta: `/v1/contratos/${id}/activacion`,
      token: caso.arrendador.token,
      cuerpo,
      operacion: "activarContrato",
    });
    expect(parte.codigo).toBe(403);
    const futura = await e.llamar({
      metodo: "POST",
      ruta: `/v1/contratos/${id}/activacion`,
      token: admin.token,
      cuerpo: { ...cuerpo, fechaRecepcion: fecha(Date.now() + 3 * DIA) },
      operacion: "activarContrato",
    });
    expect(futura.codigo).toBe(400);

    const r = await e.llamar<ContratoVista>({
      metodo: "POST",
      ruta: `/v1/contratos/${id}/activacion`,
      token: admin.token,
      cuerpo,
      operacion: "activarContrato",
    });
    expect(r.codigo).toBe(202);
    const activo = await contratoCuando(id, (c) => c.estado === "ACTIVO", "contrato ACTIVO");
    expect(activo.pagosHabilitados).toBe(true);
    await e.receptor.esperar("contrato.activo", id);
    const activar = e.oraculo.operaciones.find((o) => o.contratoId === id && o.operacion === "ACTIVAR");
    expect(activar?.decisionAdministrador?.leaseId).toBe(e.oraculo.arriendos.get(id)?.leaseId);
  });

  it("deja el pago que informa el arrendatario pendiente de aprobación hasta que decide el administrador", async () => {
    const vencimiento = (await contrato(id)).calendario[0];
    const base = { periodo: vencimiento?.periodo, monto: usd("450"), fechaPago: vencimiento?.vence };
    const invalidos: [Record<string, unknown>, number, RegExp][] = [
      [{ ...base, monto: usd("400") }, 400, /canon completo/],
      [{ ...base, periodo: "1999-01" }, 400, /no está en el calendario/],
      [{ ...base, fechaPago: fecha(Date.now() + 2 * DIA) }, 400, /fecha futura/],
    ];
    for (const [cuerpo, codigo, mensaje] of invalidos) {
      const r = await pagar(id, caso.arrendatario, cuerpo);
      expect(r.codigo).toBe(codigo);
      expect(JSON.stringify(r.cuerpo)).toMatch(mensaje);
    }
    expect((await pagar(id, caso.arrendador, base)).codigo).toBe(403);

    const r = await pagar(id, caso.arrendatario, { ...base, referenciaExterna: "DEP-001" });
    expect(r.codigo).toBe(202);
    expect(r.cuerpo).toMatchObject({ periodo: base.periodo, estado: "PENDIENTE_APROBACION", txHash: null });
    const pendiente = (await contrato(id)).solicitudesPendientes;
    expect(pendiente).toEqual([
      expect.objectContaining({ id: r.cuerpo.id, tipo: "PAGO", periodo: base.periodo, monto: usd("450.00") }),
    ]);
    expect((await pagar(id, caso.arrendatario, base)).codigo).toBe(409);

    // Solo un administrador decide, y una sola vez.
    expect((await decidir(r.cuerpo.id, caso.arrendador, "APROBADO", "Pago verificado en banco")).codigo).toBe(
      403,
    );
    expect((await decidir(randomUUID(), admin, "APROBADO", "Pago verificado en banco")).codigo).toBe(404);
    const aprobado = await decidir(r.cuerpo.id, admin, "APROBADO", "Pago verificado en el banco");
    expect(aprobado.codigo).toBe(200);
    expect(aprobado.cuerpo.solicitudesPendientes).toEqual([]);
    expect((await decidir(r.cuerpo.id, admin, "RECHAZADO", "Ya no corresponde decidirlo")).codigo).toBe(409);

    // Pagado el día del vencimiento: sin multa.
    const registrado = await pagoCuando(id, r.cuerpo.id, "REGISTRADO");
    expect(registrado).toMatchObject({
      multa: usd("0.00"),
      vence: base.fechaPago,
      fechaPago: base.fechaPago,
    });
    expect(registrado.txHash).toMatch(/^0x[0-9a-f]{64}$/);
    await e.receptor.esperar("pago.registrado", id);
    expect((await contrato(id)).onChain?.periodosPagados).toBe(1);
  });

  it("registra directo el pago del administrador, en orden, y la multa del pago tardío", async () => {
    const { calendario } = await contrato(id);
    const desordenado = await pagar(id, admin, {
      periodo: calendario[2]?.periodo,
      monto: usd("450"),
      fechaPago: fecha(hoy),
    });
    expect(desordenado.codigo).toBe(409);
    expect(JSON.stringify(desordenado.cuerpo)).toContain(`el siguiente es ${calendario[1]?.periodo}`);
    const pagado = await pagar(id, admin, {
      periodo: calendario[0]?.periodo,
      monto: usd("450"),
      fechaPago: fecha(hoy),
    });
    expect(pagado.codigo).toBe(409);

    const clave = randomUUID();
    const cuerpo = { periodo: calendario[1]?.periodo, monto: usd("450.00"), fechaPago: fecha(hoy) };
    const r = await e.llamar<PagoVista>({
      metodo: "POST",
      ruta: `/v1/contratos/${id}/pagos`,
      token: admin.token,
      cuerpo,
      clave,
      operacion: "registrarPago",
    });
    expect(r.codigo).toBe(202);
    expect(r.cuerpo.estado).toBe("PENDIENTE_ONCHAIN");
    const repetido = await e.llamar<PagoVista>({
      metodo: "POST",
      ruta: `/v1/contratos/${id}/pagos`,
      token: admin.token,
      cuerpo,
      clave,
    });
    expect(repetido.cuerpo.id).toBe(r.cuerpo.id);
    expect(repetido.cabeceras["idempotent-replayed"]).toBe("true");

    // Pagado hoy, más de un mes después del vencimiento: 5 % del canon como deuda.
    const registrado = await pagoCuando(id, r.cuerpo.id, "REGISTRADO");
    expect(registrado.multa).toEqual(usd("22.50"));
    const c = await contrato(id);
    expect(c.onChain).toMatchObject({ periodosPagados: 2, deuda: usd("22.50") });
  });

  it("guarda el rechazo de una solicitud sin enviarla a la cadena", async () => {
    const { calendario } = await contrato(id);
    const r = await pagar(id, caso.arrendatario, {
      periodo: calendario[2]?.periodo,
      monto: usd("450"),
      fechaPago: fecha(hoy),
    });
    const enviadas = e.oraculo.operaciones.length;
    const rechazo = await decidir(r.cuerpo.id, admin, "RECHAZADO", "No se encontró la transferencia");
    expect(rechazo.codigo).toBe(200);
    const pago = (await pagos(id)).find((p) => p.id === r.cuerpo.id);
    expect(pago).toMatchObject({
      estado: "RECHAZADO",
      motivoRechazo: "Rechazada por el administrador: No se encontró la transferencia",
    });
    expect(e.oraculo.operaciones.length).toBe(enviadas);
  });

  it("marca la mora del período vencido sin decisión humana, una sola vez", async () => {
    await e.api.vigilanteMora.ejecutar();
    const enMora = await contratoCuando(id, (c) => c.estado === "EN_MORA", "contrato EN_MORA");
    expect(enMora.onChain?.periodosPagados).toBe(2);
    await e.receptor.esperar("contrato.en_mora", id);
    const marcas = () =>
      e.oraculo.operaciones.filter((o) => o.contratoId === id && o.operacion === "MARCAR_MORA").length;
    expect(marcas()).toBe(1);
    await e.api.vigilanteMora.ejecutar();
    expect(marcas()).toBe(1);
    const mora = e.oraculo.operaciones.find((o) => o.contratoId === id && o.operacion === "MARCAR_MORA");
    expect(mora?.parametros.periodo).toBe(2);
    expect(mora?.decisionAdministrador).toBeUndefined();
  });

  it("descuenta de la deuda el pago de multas aprobado, sin superar la deuda", async () => {
    const pedir = (monto: string, usuario = caso.arrendatario) =>
      e.llamar<ContratoVista>({
        metodo: "POST",
        ruta: `/v1/contratos/${id}/pagos-multa`,
        token: usuario.token,
        cuerpo: { monto: usd(monto), fechaPago: fecha(hoy) },
        operacion: "registrarPagoMulta",
      });
    expect((await pedir("30.00")).codigo).toBe(409);
    expect((await pedir("0")).codigo).toBe(400);
    expect((await pedir("10.00", caso.arrendador)).codigo).toBe(403);
    const r = await pedir("10.00");
    expect(r.codigo).toBe(202);
    const solicitud = r.cuerpo.solicitudesPendientes.find((s) => s.tipo === "PAGO_MULTA");
    expect(solicitud).toMatchObject({ monto: usd("10.00"), fechaPago: fecha(hoy) });
    const aprobado = await decidir(solicitud?.id as string, admin, "APROBADO", "Multa abonada en caja");
    expect(aprobado.codigo).toBe(200);
    const c = await contratoCuando(id, (x) => x.onChain?.deuda.monto === "12.50", "deuda de 12.50");
    expect(c.estado).toBe("EN_MORA");
  });

  it("termina con la decisión del administrador y liquida la deuda contra el depósito", async () => {
    const terminar = (motivo: string, usuario: Usuario) =>
      e.llamar<ContratoVista>({
        metodo: "POST",
        ruta: `/v1/contratos/${id}/terminacion`,
        token: usuario.token,
        cuerpo: { motivo },
        operacion: "terminarContrato",
      });
    const antes = await terminar("FIN_DE_PLAZO", admin);
    expect(antes.codigo).toBe(409);
    expect(JSON.stringify(antes.cuerpo)).toContain(`El plazo termina el ${TERMINOS.fin}`);
    expect((await terminar("MUTUO_ACUERDO", auditor)).codigo).toBe(403);

    const r = await terminar("MUTUO_ACUERDO", caso.arrendador);
    expect(r.codigo).toBe(202);
    const solicitud = r.cuerpo.solicitudesPendientes.find((s) => s.tipo === "TERMINACION");
    expect(solicitud?.motivo).toBe("MUTUO_ACUERDO");
    expect((await terminar("INCUMPLIMIENTO", caso.arrendatario)).codigo).toBe(409);

    expect(
      (await decidir(solicitud?.id as string, admin, "APROBADO", "Ambas partes lo acordaron")).codigo,
    ).toBe(200);
    const terminado = await contratoCuando(id, (c) => c.estado === "TERMINADO", "contrato TERMINADO");
    // Se pagaron dos períodos: el canon de los demás ya vencidos se suma a los 12,50 de multas (ADR 0026).
    const vencidos = terminado.calendario
      .slice(2)
      .filter((v) => segundos(v.vence) <= Date.now() / 1000).length;
    const adeudado = 1250 + 45_000 * vencidos;
    const aArrendador = Math.min(adeudado, 90_000);
    expect(terminado.onChain?.deuda).toEqual(usd(((adeudado - aArrendador) / 100).toFixed(2)));
    await e.receptor.esperar("contrato.terminado", id);
    expect((await leerExpediente(caso.expediente.id, caso.arrendador)).estado).toBe("CERRADO");

    const fila = await e.api.prisma.operacionContrato.findFirst({
      where: { contratoId: id, tipo: "TERMINAR" },
    });
    expect(fila?.efecto).toEqual({
      aArrendador: String(aArrendador),
      aArrendatario: String(90_000 - aArrendador),
    });
  });

  it("deja en la bitácora cada operación, sin datos personales", async () => {
    const eventos = await e.api.prisma.eventoAuditoria.findMany({
      where: { entidad: `contrato:${id}` },
      orderBy: { secuencia: "asc" },
    });
    const acciones = eventos.map((x) => x.accion);
    for (const accion of [
      "contrato.generado",
      "contrato.firma_enviada",
      "contrato.activacion_autorizada",
      "pago.solicitado",
      "pago.autorizado",
      "solicitud.rechazada",
      "mora.detectada",
      "pago_multa.autorizado",
      "terminacion.solicitada",
      "terminacion.autorizada",
      "operacion.ejecutada",
    ]) {
      expect(acciones).toContain(accion);
    }
    expect(JSON.stringify(eventos.map((x) => x.detalle))).not.toContain(caso.arrendatario.id);
  });
});

describe("decisiones que el oráculo rechaza", () => {
  it("registra el rechazo del oráculo cuando el administrador no está autorizado on-chain", async () => {
    const caso = await expedienteAprobado();
    const id = (await generar(caso)).cuerpo.id;
    await contratoCuando(id, (c) => c.estado === "VALIDADO", "VALIDADO");
    await firmar(id, caso.arrendador);
    await firmar(id, caso.arrendatario);
    await contratoCuando(id, (c) => c.estado === "FIRMADO", "FIRMADO");
    await e.llamar({
      metodo: "POST",
      ruta: `/v1/contratos/${id}/activacion`,
      token: admin.token,
      cuerpo: { fechaRecepcion: fecha(hoy), referenciaExterna: "TRF-2026-0002" },
    });
    await contratoCuando(id, (c) => c.estado === "ACTIVO", "ACTIVO");

    // Administrador para la API, pero su cuenta no está en ORACULO_ADMINISTRADORES.
    const intruso = await e.supabase.usuario("ADMIN");
    const vencimiento = (await contrato(id)).calendario[0];
    const r = await pagar(id, intruso, {
      periodo: vencimiento?.periodo,
      monto: usd("450"),
      fechaPago: vencimiento?.vence,
    });
    expect(r.codigo).toBe(202);
    const rechazado = await pagoCuando(id, r.cuerpo.id, "RECHAZADO");
    expect(rechazado.motivoRechazo).toMatch(/^ADMINISTRADOR_NO_AUTORIZADO: /);

    // El rechazo libera el período: un administrador autorizado lo registra.
    const otro = await pagar(id, admin, {
      periodo: vencimiento?.periodo,
      monto: usd("450"),
      fechaPago: vencimiento?.vence,
    });
    expect(otro.codigo).toBe(202);
    await pagoCuando(id, otro.cuerpo.id, "REGISTRADO");
  });
});
