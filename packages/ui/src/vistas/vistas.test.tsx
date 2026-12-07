import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ModuloGobernanza } from "../ModuloGobernanza";
import {
  ADMIN,
  ARRENDADOR,
  ARRENDATARIO,
  apiFalsa,
  CONTRATO,
  EXPEDIENTE,
  montar,
  VALIDACION_REVISION,
} from "../test/apoyo";
import { Auditoria } from "./Auditoria";
import { Bandeja } from "./Bandeja";
import { DetalleContrato } from "./DetalleContrato";
import { DetalleExpediente } from "./DetalleExpediente";
import { Verificacion } from "./Verificacion";

const RESUMEN = {
  ...EXPEDIENTE,
  documentos: { total: 2, porEstado: { ATESTADO: 1, REVISION_HUMANA: 1 } },
  creadoEn: "2026-11-05T09:00:00Z",
  actualizadoEn: "2026-11-05T11:00:00Z",
};

describe("bandeja de expedientes", () => {
  it("lista los expedientes con su resumen y filtra por estado", async () => {
    const api = apiFalsa({ "GET /v1/expedientes": { json: { items: [RESUMEN], nextCursor: null } } });
    montar(<Bandeja />, { fetch: api.fetch, usuario: ARRENDADOR });
    expect(await screen.findByText("bemani-torre-a-101")).toBeInTheDocument();
    expect(screen.getByText("1 en revisión")).toBeInTheDocument();
    expect(screen.getByText("Arrendador · Arrendatario")).toBeInTheDocument();
    expect(api.peticiones[0]?.cabeceras.get("authorization")).toBe("Bearer token-de-prueba");

    await userEvent.selectOptions(screen.getByLabelText("Estado"), "APROBADO");
    await waitFor(() => expect(api.peticiones.at(-1)?.ruta).toContain("estado=APROBADO"));
  });

  it("crea un expediente con Idempotency-Key y solo lo ofrece a quien puede crearlo", async () => {
    const api = apiFalsa({
      "GET /v1/expedientes": { json: { items: [], nextCursor: null } },
      "POST /v1/expedientes": { status: 201, json: { ...EXPEDIENTE, partes: [], documentos: [] } },
    });
    montar(<Bandeja />, { fetch: api.fetch, usuario: ARRENDADOR });
    await userEvent.click(await screen.findByRole("button", { name: "Nuevo expediente" }));
    await userEvent.type(screen.getByLabelText("Id del inmueble en la plataforma"), "bemani-nuevo");
    await userEvent.click(screen.getByRole("button", { name: "Crear expediente" }));
    await waitFor(() => expect(api.peticiones.some((p) => p.metodo === "POST")).toBe(true));
    const post = api.peticiones.find((p) => p.metodo === "POST");
    expect(post?.cuerpo).toEqual({ externalPropertyId: "bemani-nuevo" });
    expect(post?.cabeceras.get("idempotency-key")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("no ofrece crear expedientes al arrendatario", async () => {
    const api = apiFalsa({ "GET /v1/expedientes": { json: { items: [], nextCursor: null } } });
    montar(<Bandeja />, { fetch: api.fetch, usuario: ARRENDATARIO });
    expect(await screen.findByText("No hay expedientes que mostrar")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Nuevo expediente" })).not.toBeInTheDocument();
  });
});

describe("detalle del expediente", () => {
  const rutas = {
    [`GET /v1/expedientes/${EXPEDIENTE.id}`]: { json: EXPEDIENTE },
    "GET /v1/documentos/d-2/validacion": { json: VALIDACION_REVISION },
  };

  it("agrupa los documentos por parte y solo deja subir a su dueño", async () => {
    const api = apiFalsa(rutas);
    montar(<DetalleExpediente expedienteId={EXPEDIENTE.id} />, { fetch: api.fetch, usuario: ARRENDATARIO });
    const propia = (await screen.findByText("Documentos del arrendatario")).closest("section") as HTMLElement;
    const ajena = screen.getByText("Documentos del arrendador").closest("section") as HTMLElement;
    expect(within(propia).getByRole("button", { name: "Subir documento" })).toBeInTheDocument();
    expect(within(ajena).queryByRole("button", { name: "Subir documento" })).not.toBeInTheDocument();
    expect(within(ajena).getByText("Atestado on-chain")).toBeInTheDocument();
    // Cada uno abre sus archivos; el arrendatario no abre los del arrendador.
    expect(within(propia).getByRole("button", { name: "Ver documento: Rol de pagos" })).toBeInTheDocument();
    expect(within(ajena).queryByRole("button", { name: /^Ver documento/ })).not.toBeInTheDocument();
    expect(within(ajena).getAllByRole("link", { name: /Blockscout/ })[0]).toHaveAttribute(
      "href",
      `https://explorador.prueba/tx/0x${"4".repeat(64)}`,
    );
    expect(screen.queryByRole("button", { name: "Invitar" })).not.toBeInTheDocument();
  });

  it("muestra al administrador el resultado de la IA y registra su decisión firmada", async () => {
    const api = apiFalsa({
      ...rutas,
      "GET /v1/documentos/d-2/archivo": { archivo: "%PDF-1.7", tipo: "application/pdf" },
      "POST /v1/validaciones/v-2/decision": {
        json: {
          ...VALIDACION_REVISION,
          revisionHumana: { decision: "APROBADO", motivo: "ok", adminId: "u-admin" },
        },
      },
    });
    montar(<DetalleExpediente expedienteId={EXPEDIENTE.id} />, { fetch: api.fetch, usuario: ADMIN });
    expect(await screen.findByText("Requiere revisión humana")).toBeInTheDocument();
    expect(screen.getByText("El NER no confirma el ingreso")).toBeInTheDocument();
    expect(screen.getByText("0.71")).toBeInTheDocument();
    expect(screen.getByText("1450.00")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Resolver revisión" }));
    const dialogo = screen.getByRole("dialog", { name: "Resolver revisión humana" });
    // El administrador ve el archivo original junto a su decisión (ADR 0029).
    expect(await within(dialogo).findByTitle("Archivo: Rol de pagos")).toBeInTheDocument();
    const aprobar = within(dialogo).getByRole("button", { name: "Aprobar y atestar" });
    expect(aprobar).toBeDisabled();
    await userEvent.type(within(dialogo).getByLabelText("Motivo"), "Ingreso confirmado con el empleador");
    await userEvent.click(aprobar);
    await waitFor(() =>
      expect(api.peticiones.find((p) => p.metodo === "POST")?.cuerpo).toEqual({
        decision: "APROBADO",
        motivo: "Ingreso confirmado con el empleador",
      }),
    );
  });

  it("deja al arrendador del expediente abrir los documentos de su arrendatario", async () => {
    const api = apiFalsa({
      ...rutas,
      "GET /v1/documentos/d-2/archivo": { archivo: "%PDF-1.7", tipo: "application/pdf" },
    });
    montar(<DetalleExpediente expedienteId={EXPEDIENTE.id} />, { fetch: api.fetch, usuario: ARRENDADOR });
    const inquilino = (await screen.findByText("Documentos del arrendatario")).closest(
      "section",
    ) as HTMLElement;
    await userEvent.click(within(inquilino).getByRole("button", { name: "Ver documento: Rol de pagos" }));
    expect(await screen.findByTitle("Archivo: Rol de pagos")).toBeInTheDocument();
  });

  it("invita una parte desde el directorio de la plataforma", async () => {
    const api = apiFalsa({
      [`GET /v1/expedientes/${EXPEDIENTE.id}`]: {
        json: { ...EXPEDIENTE, partes: [EXPEDIENTE.partes[0]], documentos: [] },
      },
      [`POST /v1/expedientes/${EXPEDIENTE.id}/partes`]: { status: 201, json: EXPEDIENTE.partes[1] },
    });
    const { fetch } = api;
    const { rerender: _ } = montar(<DetalleExpediente expedienteId={EXPEDIENTE.id} />, {
      fetch,
      usuario: ARRENDADOR,
    });
    await userEvent.click(await screen.findByRole("button", { name: "Invitar" }));
    const dialogo = screen.getByRole("dialog", { name: "Invitar una parte" });
    await userEvent.type(within(dialogo).getByLabelText("Id del usuario en Supabase"), "u-arrendatario");
    await userEvent.type(within(dialogo).getByLabelText("Nombre declarado (opcional)"), "Persona de prueba");
    await userEvent.click(within(dialogo).getByRole("button", { name: "Invitar" }));
    await waitFor(() =>
      expect(api.peticiones.find((p) => p.metodo === "POST")?.cuerpo).toEqual({
        externalUserId: "u-arrendatario",
        rol: "ARRENDATARIO",
        nombreDeclarado: "Persona de prueba",
      }),
    );
  });

  it("sube un documento como formulario multipart", async () => {
    const api = apiFalsa({
      ...rutas,
      [`POST /v1/expedientes/${EXPEDIENTE.id}/documentos`]: { status: 202, json: EXPEDIENTE.documentos[1] },
    });
    montar(<DetalleExpediente expedienteId={EXPEDIENTE.id} />, { fetch: api.fetch, usuario: ARRENDATARIO });
    await userEvent.click(await screen.findByRole("button", { name: "Subir documento" }));
    const dialogo = screen.getByRole("dialog", { name: "Subir documento" });
    await userEvent.selectOptions(within(dialogo).getByLabelText("Tipo de documento"), "CEDULA");
    await userEvent.upload(
      within(dialogo).getByLabelText("Archivo"),
      new File(["%PDF-1.7"], "cedula.pdf", { type: "application/pdf" }),
    );
    await userEvent.click(within(dialogo).getByRole("button", { name: "Subir y validar" }));
    await waitFor(() => expect(api.peticiones.some((p) => p.metodo === "POST")).toBe(true));
    const formulario = api.peticiones.find((p) => p.metodo === "POST")?.cuerpo as FormData;
    expect(formulario.get("tipo")).toBe("CEDULA");
    expect((formulario.get("archivo") as File).name).toBe("cedula.pdf");
  });
});

describe("contrato", () => {
  const rutas = {
    [`GET /v1/contratos/${CONTRATO.id}`]: { json: CONTRATO },
    [`GET /v1/expedientes/${EXPEDIENTE.id}`]: { json: EXPEDIENTE },
    [`GET /v1/contratos/${CONTRATO.id}/pagos`]: { json: { items: [] } },
  };

  it("deja firmar a la parte que falta, con aceptación de términos", async () => {
    const api = apiFalsa({
      ...rutas,
      [`POST /v1/contratos/${CONTRATO.id}/firmas`]: { status: 202, json: CONTRATO },
    });
    montar(<DetalleContrato contratoId={CONTRATO.id} />, { fetch: api.fetch, usuario: ARRENDATARIO });
    const firmar = await screen.findByRole("button", { name: "Firmar contrato" });
    expect(firmar).toBeDisabled();
    expect(screen.getByText("#7")).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText("Acepto los términos del contrato"));
    await userEvent.click(firmar);
    await waitFor(() =>
      expect(api.peticiones.find((p) => p.metodo === "POST")?.cuerpo).toEqual({ aceptaTerminos: true }),
    );
  });

  it("no deja firmar otra vez a quien ya firmó", async () => {
    const api = apiFalsa(rutas);
    montar(<DetalleContrato contratoId={CONTRATO.id} />, { fetch: api.fetch, usuario: ARRENDADOR });
    expect(await screen.findByText(/Ya firmó/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Firmar contrato" })).not.toBeInTheDocument();
  });

  it("muestra al administrador el calendario y las solicitudes pendientes para decidirlas", async () => {
    const activo = {
      ...CONTRATO,
      estado: "ACTIVO",
      firmas: [],
      solicitudesPendientes: [
        {
          id: "s-1",
          tipo: "PAGO",
          solicitadaEn: "2026-11-05T12:00:00Z",
          periodo: "2026-11",
          monto: CONTRATO.canonMensual,
        },
      ],
    };
    const api = apiFalsa({
      ...rutas,
      [`GET /v1/contratos/${CONTRATO.id}`]: { json: activo },
      [`GET /v1/contratos/${CONTRATO.id}/pagos`]: {
        json: {
          items: [
            {
              id: "s-1",
              periodo: "2026-11",
              monto: CONTRATO.canonMensual,
              estado: "PENDIENTE_APROBACION",
              fechaPago: "2026-11-04",
            },
          ],
        },
      },
      "POST /v1/solicitudes/s-1/decision": { json: activo },
    });
    montar(<DetalleContrato contratoId={CONTRATO.id} />, { fetch: api.fetch, usuario: ADMIN });
    expect(await screen.findByText("Solicitudes pendientes")).toBeInTheDocument();
    expect(await screen.findByText("Espera aprobación")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Decidir" }));
    const dialogo = screen.getByRole("dialog");
    await userEvent.type(within(dialogo).getByLabelText("Motivo"), "Transferencia verificada");
    await userEvent.click(within(dialogo).getByRole("button", { name: "Aprobar" }));
    await waitFor(() =>
      expect(api.peticiones.find((p) => p.metodo === "POST")?.ruta).toBe("/v1/solicitudes/s-1/decision"),
    );
  });
});

describe("contrato sin módulo de pagos (ADR 0030)", () => {
  const registro = (estado: string) => ({ ...CONTRATO, estado, pagosHabilitados: false, firmas: [] });
  const montarRegistro = (
    contrato: unknown,
    post: Record<string, { status?: number; json: unknown }> = {},
  ) => {
    const api = apiFalsa({
      [`GET /v1/contratos/${CONTRATO.id}`]: { json: contrato },
      [`GET /v1/expedientes/${EXPEDIENTE.id}`]: { json: EXPEDIENTE },
      ...post,
    });
    montar(<DetalleContrato contratoId={CONTRATO.id} />, { fetch: api.fetch, usuario: ADMIN });
    return api;
  };

  it("no ofrece pagos ni multas y muestra la cadena como registro", async () => {
    const api = montarRegistro(registro("ACTIVO"));
    expect(await screen.findByText(/Registro inmutable del contrato aprobado/)).toBeInTheDocument();
    expect(screen.queryByText("Calendario")).not.toBeInTheDocument();
    expect(screen.queryByText("Depósito")).not.toBeInTheDocument();
    expect(screen.queryByText("Día de pago")).not.toBeInTheDocument();
    expect(screen.getByText("En vigencia, token emitido")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Registrar pago" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pagar multas" })).not.toBeInTheDocument();
    expect(screen.queryByText("Deuda por multas")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Terminar contrato" })).toBeInTheDocument();
    expect(api.peticiones.some((p) => p.ruta.endsWith("/pagos"))).toBe(false);
  });

  it("activa con la confirmación de la entrada en vigencia, sin depósito", async () => {
    const api = montarRegistro(registro("FIRMADO"), {
      [`POST /v1/contratos/${CONTRATO.id}/activacion`]: { status: 202, json: CONTRATO },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Confirmar y activar" }));
    const dialogo = screen.getByRole("dialog", { name: "Confirmar la entrada en vigencia" });
    await userEvent.type(within(dialogo).getByLabelText("Referencia del acta o de la entrega"), "ACTA-0001");
    await userEvent.click(within(dialogo).getByRole("button", { name: "Activar arriendo" }));
    await waitFor(() =>
      expect(api.peticiones.find((p) => p.metodo === "POST")?.cuerpo).toMatchObject({
        referenciaExterna: "ACTA-0001",
      }),
    );
  });
});

describe("operaciones del administrador sobre el contrato", () => {
  const conEstado = (estado: string, extra: Record<string, unknown> = {}) => ({
    ...CONTRATO,
    estado,
    ...extra,
  });
  const montarContrato = (contrato: unknown, post: Record<string, { status?: number; json: unknown }>) => {
    const api = apiFalsa({
      [`GET /v1/contratos/${CONTRATO.id}`]: { json: contrato },
      [`GET /v1/expedientes/${EXPEDIENTE.id}`]: { json: EXPEDIENTE },
      [`GET /v1/contratos/${CONTRATO.id}/pagos`]: { json: { items: [] } },
      ...post,
    });
    montar(<DetalleContrato contratoId={CONTRATO.id} />, { fetch: api.fetch, usuario: ADMIN });
    return api;
  };
  const enviado = async (api: ReturnType<typeof apiFalsa>, ruta: string) => {
    await waitFor(() => expect(api.peticiones.find((p) => p.metodo === "POST")?.ruta).toBe(ruta));
    return api.peticiones.find((p) => p.metodo === "POST")?.cuerpo;
  };

  it("confirma el depósito con una referencia y activa el arriendo", async () => {
    const api = montarContrato(conEstado("FIRMADO"), {
      [`POST /v1/contratos/${CONTRATO.id}/activacion`]: { status: 202, json: CONTRATO },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Confirmar depósito y activar" }));
    const dialogo = screen.getByRole("dialog", { name: "Confirmar el depósito" });
    const activar = within(dialogo).getByRole("button", { name: "Activar arriendo" });
    expect(activar).toBeDisabled();
    await userEvent.type(
      within(dialogo).getByLabelText("Referencia de la transferencia o del recibo"),
      "TRF-0001",
    );
    await userEvent.click(activar);
    expect(await enviado(api, `/v1/contratos/${CONTRATO.id}/activacion`)).toMatchObject({
      referenciaExterna: "TRF-0001",
    });
  });

  it("registra el pago del siguiente período del calendario", async () => {
    const api = montarContrato(conEstado("ACTIVO"), {
      [`POST /v1/contratos/${CONTRATO.id}/pagos`]: { status: 202, json: {} },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Registrar pago" }));
    const dialogo = screen.getByRole("dialog", { name: "Pago mensual" });
    await waitFor(() => expect(within(dialogo).getByLabelText("Período")).toHaveValue("2026-11"));
    await userEvent.click(within(dialogo).getByRole("button", { name: "Registrar pago" }));
    expect(await enviado(api, `/v1/contratos/${CONTRATO.id}/pagos`)).toMatchObject({
      periodo: "2026-11",
      monto: CONTRATO.canonMensual,
    });
  });

  it("cobra multas sin superar la deuda vigente", async () => {
    const enMora = conEstado("EN_MORA", {
      onChain: { ...CONTRATO.onChain, deuda: { monto: "22.50", moneda: "USD" } },
    });
    const api = montarContrato(enMora, {
      [`POST /v1/contratos/${CONTRATO.id}/pagos-multa`]: { status: 202, json: {} },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Pagar multas" }));
    const dialogo = screen.getByRole("dialog", { name: "Pago de multas" });
    const monto = within(dialogo).getByLabelText("Monto (USD)");
    const pagar = within(dialogo).getByRole("button", { name: "Registrar pago de multas" });
    await userEvent.clear(monto);
    await userEvent.type(monto, "30.00");
    expect(pagar).toBeDisabled();
    await userEvent.clear(monto);
    await userEvent.type(monto, "22.50");
    await userEvent.click(pagar);
    expect(await enviado(api, `/v1/contratos/${CONTRATO.id}/pagos-multa`)).toMatchObject({
      monto: { monto: "22.50", moneda: "USD" },
    });
  });

  it("termina el contrato con el motivo elegido", async () => {
    const api = montarContrato(conEstado("ACTIVO"), {
      [`POST /v1/contratos/${CONTRATO.id}/terminacion`]: { status: 202, json: {} },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Terminar contrato" }));
    const dialogo = screen.getByRole("dialog", { name: "Terminar el contrato" });
    await userEvent.click(within(dialogo).getByRole("button", { name: "Terminar" }));
    expect(await enviado(api, `/v1/contratos/${CONTRATO.id}/terminacion`)).toMatchObject({
      motivo: "MUTUO_ACUERDO",
    });
  });

  it("muestra el error de la API dentro del diálogo", async () => {
    montarContrato(conEstado("ACTIVO"), {
      [`POST /v1/contratos/${CONTRATO.id}/terminacion`]: {
        status: 409,
        json: { type: "about:blank", title: "Conflicto", status: 409, detail: "Hay pagos pendientes." },
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Terminar contrato" }));
    const dialogo = screen.getByRole("dialog", { name: "Terminar el contrato" });
    await userEvent.click(within(dialogo).getByRole("button", { name: "Terminar" }));
    expect(await within(dialogo).findByText(/Hay pagos pendientes/)).toBeInTheDocument();
  });
});

describe("verificación pública", () => {
  const huella = `0x${"2".repeat(64)}`;

  it("confirma un documento atestado sin sesión", async () => {
    const api = apiFalsa({
      [`GET /v1/verificar/${huella}`]: {
        json: {
          valido: true,
          tipo: "CEDULA",
          atestadoEn: "2026-11-05T10:01:00Z",
          easUid: `0x${"3".repeat(64)}`,
        },
      },
    });
    montar(<Verificacion huella={huella} />, { fetch: api.fetch });
    expect(await screen.findByText("Documento auténtico")).toBeInTheDocument();
    expect(screen.getByText("Cédula de identidad")).toBeInTheDocument();
  });

  it("distingue una atestación revocada y rechaza huellas mal formadas", async () => {
    const api = apiFalsa({ [`GET /v1/verificar/${huella}`]: { json: { valido: false, revocado: true } } });
    montar(<Verificacion huella={huella} />, { fetch: api.fetch });
    expect(await screen.findByText("Atestación revocada")).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText("Huella con sal"));
    await userEvent.type(screen.getByLabelText("Huella con sal"), "0x123");
    expect(screen.getByRole("button", { name: "Verificar" })).toBeDisabled();
  });
});

describe("auditoría", () => {
  it("marca si cada evento enlaza con el anterior", async () => {
    const api = apiFalsa({
      "GET /v1/auditoria": {
        json: {
          items: [
            {
              id: "e1",
              actor: "usuario:a",
              accion: "expediente.creado",
              entidad: "expediente:1",
              ocurridoEn: "2026-11-05T09:00:00Z",
              hash: "0xaa",
              prevHash: null,
            },
            {
              id: "e2",
              actor: "usuario:a",
              accion: "parte.agregada",
              entidad: "expediente:1",
              ocurridoEn: "2026-11-05T09:01:00Z",
              hash: "0xbb",
              prevHash: "0xaa",
            },
            {
              id: "e3",
              actor: "usuario:a",
              accion: "documento.recibido",
              entidad: "documento:1",
              ocurridoEn: "2026-11-05T09:02:00Z",
              hash: "0xcc",
              prevHash: "0xzz",
            },
          ],
          nextCursor: null,
        },
      },
    });
    montar(<Auditoria />, { fetch: api.fetch, usuario: ADMIN });
    expect(await screen.findByText("parte.agregada")).toBeInTheDocument();
    expect(screen.getAllByLabelText("Enlaza con el evento anterior")).toHaveLength(1);
    expect(screen.getAllByLabelText("No enlaza con el evento anterior")).toHaveLength(1);
  });
});

describe("módulo montado bajo una ruta de la plataforma", () => {
  it("resuelve los enlaces desde la ruta base aunque se entre por un detalle", async () => {
    const api = apiFalsa({
      [`GET /v1/expedientes/${EXPEDIENTE.id}`]: {
        json: { ...EXPEDIENTE, estado: "CONTRATADO", contratoId: CONTRATO.id },
      },
    });
    montar(
      <ModuloGobernanza
        api={{ baseUrl: "https://api.prueba", obtenerToken: () => "t", fetch: api.fetch }}
        usuario={ADMIN}
      />,
      {
        fetch: api.fetch,
        ruta: `/gobernanza/expedientes/${EXPEDIENTE.id}`,
        patron: "/gobernanza/*",
      },
    );
    expect(await screen.findByRole("link", { name: /Ver contrato/ })).toHaveAttribute(
      "href",
      `/gobernanza/contratos/${CONTRATO.id}`,
    );
    const navegacion = screen.getByRole("navigation", { name: "Módulo de gobernanza" });
    expect(within(navegacion).getByRole("link", { name: /Expedientes/ })).toHaveAttribute(
      "href",
      "/gobernanza",
    );
    expect(within(navegacion).getByRole("link", { name: /Verificación pública/ })).toHaveAttribute(
      "href",
      "/gobernanza/verificar",
    );
  });
});
