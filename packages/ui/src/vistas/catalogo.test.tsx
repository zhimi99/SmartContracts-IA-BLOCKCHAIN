import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ADMIN, ARRENDADOR, ARRENDATARIO, apiFalsa, EXPEDIENTE, montar } from "../test/apoyo";
import { Catalogo } from "./Catalogo";
import { DetalleInmueble } from "./DetalleInmueble";
import { DetallePostulacion } from "./DetallePostulacion";
import { Postulaciones } from "./Postulaciones";
import { VerificacionManual } from "./VerificacionManual";

const INMUEBLE = {
  id: "33333333-3333-4333-8333-333333333333",
  calidad: "INMOBILIARIA",
  anunciante: "Inmobiliaria Los Andes",
  titulo: "Departamento con balcón en Torre A",
  descripcion: "Dos habitaciones, cocina abierta y parqueadero.",
  tipo: "DEPARTAMENTO",
  sector: "BEMANI · Torre A",
  ciudad: "Cuenca",
  canonMensual: { monto: "450.00", moneda: "USD" },
  deposito: { monto: "900.00", moneda: "USD" },
  habitaciones: 2,
  banos: 1,
  areaM2: 72,
  capacidad: 3,
  amoblado: true,
  admiteMascotas: true,
  disponibleDesde: "2026-12-01",
  estado: "PUBLICADO",
  publicadoEn: "2026-11-10T10:00:00Z",
  propio: false,
};

const PUNTAJE = {
  version: "bemani-1",
  total: 82,
  nivel: "ALTO",
  verificacion: "COMPLETA",
  relacionCanonIngreso: 0.24,
  componentes: [
    { clave: "documentos", puntos: 35, maximo: 35, detalle: "Cédula y rol de pagos verificados." },
    { clave: "capacidad", puntos: 27, maximo: 30, detalle: "El canon es el 24 % del ingreso." },
  ],
  sugerencias: [
    { tipo: "RIESGO", mensaje: "Tiene un contrato en mora." },
    { tipo: "POSITIVA", mensaje: "Ingreso verificado holgado." },
  ],
};

const POSTULACION = {
  id: "44444444-4444-4444-8444-444444444444",
  inmuebleId: INMUEBLE.id,
  inmueble: { titulo: INMUEBLE.titulo, sector: INMUEBLE.sector, canonMensual: INMUEBLE.canonMensual },
  expedienteId: EXPEDIENTE.id,
  postulanteId: "u-arrendatario",
  estado: "ENVIADA",
  nombrePostulante: "María Fernanda Ruiz",
  ocupantes: 2,
  mascotas: true,
  fechaIngreso: "2026-12-01",
  mensaje: "Trabajo cerca de la torre.",
  documentos: [
    { id: "d-1", tipo: "CEDULA", estado: "ATESTADO", scoreIa: 0.97, revisadoPorHumano: false },
    { id: "d-2", tipo: "ROL_DE_PAGOS", estado: "ATESTADO", scoreIa: 0.7, revisadoPorHumano: true },
  ],
  puntaje: PUNTAJE,
  creadaEn: "2026-11-11T10:00:00Z",
  actualizadaEn: "2026-11-11T10:00:00Z",
};

const pagina = (items: unknown[]) => ({ json: { items, nextCursor: null } });

describe("catálogo de inmuebles", () => {
  it("muestra al arrendatario el catálogo público y filtra", async () => {
    const api = apiFalsa({
      "GET /v1/inmuebles": pagina([{ ...INMUEBLE, miPostulacionId: POSTULACION.id }]),
    });
    montar(<Catalogo />, { fetch: api.fetch, usuario: ARRENDATARIO });
    expect(await screen.findByText(INMUEBLE.titulo)).toBeInTheDocument();
    expect(screen.getByText("Ya postuló")).toBeInTheDocument();
    expect(screen.getByText("Amoblado")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Publicar inmueble" })).not.toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText("Tipo"), "CASA");
    await userEvent.type(screen.getByLabelText("Canon máximo (USD)"), "600");
    await userEvent.selectOptions(screen.getByLabelText("Habitaciones mínimas"), "2");
    await waitFor(() => {
      const ruta = api.peticiones.at(-1)?.ruta ?? "";
      expect(ruta).toContain("tipo=CASA");
      expect(ruta).toContain("canonMaximo=600");
      expect(ruta).toContain("habitacionesMinimas=2");
    });
  });

  it("muestra al arrendador sus inmuebles con postulantes y publica uno nuevo", async () => {
    const api = apiFalsa({
      "GET /v1/inmuebles": pagina([
        { ...INMUEBLE, propio: true, postulaciones: { total: 3, pendientes: 2 } },
      ]),
      "POST /v1/inmuebles": { status: 201, json: { ...INMUEBLE, propio: true } },
    });
    montar(<Catalogo />, { fetch: api.fetch, usuario: ARRENDADOR });
    expect(await screen.findByText("3 postulantes · 2 por decidir")).toBeInTheDocument();
    expect(api.peticiones[0]?.ruta).toContain("propios=true");

    await userEvent.click(screen.getByRole("tab", { name: "Catálogo público" }));
    await waitFor(() => expect(api.peticiones.at(-1)?.ruta).not.toContain("propios"));

    await userEvent.click(screen.getByRole("button", { name: "Publicar inmueble" }));
    const dialogo = screen.getByRole("dialog", { name: "Publicar inmueble" });
    const publicar = within(dialogo).getByRole("button", { name: "Publicar" });
    expect(publicar).toBeDisabled();
    await userEvent.selectOptions(within(dialogo).getByLabelText("Publica como"), "ENCARGADO");
    await userEvent.type(
      within(dialogo).getByLabelText("Inmobiliaria o encargado"),
      "Administración Torre B",
    );
    await userEvent.type(within(dialogo).getByLabelText("Título"), "Suite amoblada Torre B");
    await userEvent.type(within(dialogo).getByLabelText("Descripción"), "Suite con vista al parque.");
    await userEvent.selectOptions(within(dialogo).getByLabelText("Tipo"), "SUITE");
    await userEvent.type(within(dialogo).getByLabelText("Sector o torre"), "BEMANI · Torre B");
    await userEvent.type(within(dialogo).getByLabelText("Canon mensual (USD)"), "380.00");
    // Sin el módulo de pagos (ADR 0030) el formulario no pide depósito y envía cero.
    expect(within(dialogo).queryByLabelText("Depósito (USD)")).not.toBeInTheDocument();
    await userEvent.click(within(dialogo).getByLabelText("Amoblado"));
    await userEvent.click(within(dialogo).getByLabelText("Admite mascotas"));
    await userEvent.click(publicar);
    await waitFor(() => expect(api.peticiones.some((p) => p.metodo === "POST")).toBe(true));
    const post = api.peticiones.find((p) => p.metodo === "POST");
    expect(post?.cuerpo).toMatchObject({
      calidad: "ENCARGADO",
      anunciante: "Administración Torre B",
      tipo: "SUITE",
      canonMensual: { monto: "380.00", moneda: "USD" },
      deposito: { monto: "0.00", moneda: "USD" },
      amoblado: true,
      admiteMascotas: true,
    });
    expect(post?.cabeceras.get("idempotency-key")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("avisa cuando no hay inmuebles", async () => {
    const api = apiFalsa({ "GET /v1/inmuebles": pagina([]) });
    montar(<Catalogo />, { fetch: api.fetch, usuario: ARRENDADOR });
    expect(await screen.findByText("No hay inmuebles que mostrar")).toBeInTheDocument();
  });
});

describe("ficha del inmueble", () => {
  const ruta = `/catalogo/${INMUEBLE.id}`;
  const patron = "/catalogo/:inmuebleId";

  it("deja postular al arrendatario con sus datos declarados", async () => {
    const api = apiFalsa({
      [`GET /v1/inmuebles/${INMUEBLE.id}`]: { json: { ...INMUEBLE, miPostulacionId: null } },
      [`POST /v1/inmuebles/${INMUEBLE.id}/postulaciones`]: { status: 201, json: POSTULACION },
    });
    montar(<DetalleInmueble />, { fetch: api.fetch, usuario: ARRENDATARIO, ruta, patron });
    const enviar = await screen.findByRole("button", { name: "Enviar postulación" });
    expect(enviar).toBeDisabled();
    expect(screen.queryByText("Personas que quieren arrendar")).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Nombre completo"), "María Fernanda Ruiz");
    await userEvent.type(screen.getByLabelText("Cédula o RUC"), "01-0203-0405");
    await userEvent.type(screen.getByLabelText("Ingreso mensual neto (USD)"), "1900.00");
    await userEvent.clear(screen.getByLabelText("Ocupantes"));
    await userEvent.type(screen.getByLabelText("Ocupantes"), "2");
    await userEvent.click(screen.getByLabelText("Tengo mascotas"));
    await userEvent.type(screen.getByLabelText("Mensaje para el arrendador (opcional)"), "Hola");
    await userEvent.click(enviar);
    await waitFor(() =>
      expect(api.peticiones.find((p) => p.metodo === "POST")?.cuerpo).toEqual({
        nombreDeclarado: "María Fernanda Ruiz",
        identificacionDeclarada: "0102030405",
        ingresoMensual: { monto: "1900.00", moneda: "USD" },
        ocupantes: 2,
        mascotas: true,
        fechaIngreso: "2026-12-01",
        mensaje: "Hola",
      }),
    );
  });

  it("enlaza la postulación viva en vez de repetirla", async () => {
    const api = apiFalsa({
      [`GET /v1/inmuebles/${INMUEBLE.id}`]: { json: { ...INMUEBLE, miPostulacionId: POSTULACION.id } },
    });
    montar(<DetalleInmueble />, { fetch: api.fetch, usuario: ARRENDATARIO, ruta, patron });
    expect(await screen.findByText("Ya postuló a este inmueble")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ver mi postulación" })).toHaveAttribute(
      "href",
      `/postulaciones/${POSTULACION.id}`,
    );
  });

  it("muestra al arrendador sus postulantes ordenados por puntaje y pausa la publicación", async () => {
    const otra = {
      ...POSTULACION,
      id: "55555555-5555-4555-8555-555555555555",
      nombrePostulante: "Jorge Andrade",
      mascotas: false,
      ocupantes: 1,
      puntaje: { ...PUNTAJE, total: 41, nivel: "BAJO", verificacion: "REQUIERE_REVISION" },
    };
    const api = apiFalsa({
      [`GET /v1/inmuebles/${INMUEBLE.id}`]: { json: { ...INMUEBLE, propio: true } },
      "GET /v1/postulaciones": pagina([otra, POSTULACION]),
      [`POST /v1/inmuebles/${INMUEBLE.id}/estado`]: {
        json: { ...INMUEBLE, propio: true, estado: "PAUSADO" },
      },
    });
    montar(<DetalleInmueble />, { fetch: api.fetch, usuario: ARRENDADOR, ruta, patron });
    const lista = (await screen.findByText("Personas que quieren arrendar")).closest(
      "section",
    ) as HTMLElement;
    await waitFor(() => expect(within(lista).getAllByRole("link")).toHaveLength(2));
    const [primera, segunda] = within(lista).getAllByRole("link");
    expect(primera).toHaveTextContent("María Fernanda Ruiz");
    expect(primera).toHaveTextContent("con mascotas");
    expect(segunda).toHaveTextContent("Jorge Andrade");
    expect(within(segunda as HTMLElement).getByText("No recomendado")).toBeInTheDocument();
    expect(api.peticiones.find((p) => p.ruta.startsWith("/v1/postulaciones"))?.ruta).toContain(
      `inmuebleId=${INMUEBLE.id}`,
    );
    expect(screen.queryByRole("button", { name: "Enviar postulación" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Pausar publicación" }));
    await waitFor(() =>
      expect(api.peticiones.find((p) => p.metodo === "POST")?.cuerpo).toEqual({ estado: "PAUSADO" }),
    );
  });

  it("explica la reserva y el vacío de postulantes", async () => {
    const api = apiFalsa({
      [`GET /v1/inmuebles/${INMUEBLE.id}`]: { json: { ...INMUEBLE, propio: true, estado: "RESERVADO" } },
      "GET /v1/postulaciones": pagina([]),
    });
    montar(<DetalleInmueble />, { fetch: api.fetch, usuario: ARRENDADOR, ruta, patron });
    expect(await screen.findByText(/Reservado para un postulante aceptado/)).toBeInTheDocument();
    expect(await screen.findByText("Todavía no hay postulantes")).toBeInTheDocument();
  });

  it("ofrece volver a publicar un inmueble pausado", async () => {
    const api = apiFalsa({
      [`GET /v1/inmuebles/${INMUEBLE.id}`]: { json: { ...INMUEBLE, estado: "PAUSADO" } },
      "GET /v1/postulaciones": pagina([]),
    });
    montar(<DetalleInmueble />, { fetch: api.fetch, usuario: ADMIN, ruta, patron });
    expect(await screen.findByRole("button", { name: "Volver a publicar" })).toBeInTheDocument();
  });

  it("muestra el error si el inmueble no existe", async () => {
    const api = apiFalsa({});
    montar(<DetalleInmueble />, { fetch: api.fetch, usuario: ARRENDATARIO, ruta, patron });
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});

describe("postulaciones", () => {
  it("lista las postulaciones del arrendatario y filtra por estado", async () => {
    const api = apiFalsa({ "GET /v1/postulaciones": pagina([POSTULACION]) });
    montar(<Postulaciones />, { fetch: api.fetch, usuario: ARRENDATARIO });
    expect(await screen.findByText("Mis postulaciones")).toBeInTheDocument();
    expect(await screen.findByText(INMUEBLE.titulo)).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText("Estado"), "ACEPTADA");
    await waitFor(() => expect(api.peticiones.at(-1)?.ruta).toContain("estado=ACEPTADA"));
  });

  it("avisa al arrendador cuando nadie ha postulado", async () => {
    const api = apiFalsa({ "GET /v1/postulaciones": pagina([]) });
    montar(<Postulaciones />, { fetch: api.fetch, usuario: ARRENDADOR });
    expect(await screen.findByText("Postulantes a mis inmuebles")).toBeInTheDocument();
    expect(await screen.findByText("Aún nadie ha postulado.")).toBeInTheDocument();
  });
});

describe("detalle de la postulación", () => {
  const ruta = `/postulaciones/${POSTULACION.id}`;
  const patron = "/postulaciones/:postulacionId";
  const base = {
    [`GET /v1/postulaciones/${POSTULACION.id}`]: { json: POSTULACION },
    [`GET /v1/inmuebles/${INMUEBLE.id}`]: { json: { ...INMUEBLE, propio: true } },
  };

  it("muestra al arrendador el puntaje, las sugerencias y deja aceptar", async () => {
    const api = apiFalsa({
      ...base,
      [`POST /v1/postulaciones/${POSTULACION.id}/decision`]: { json: { ...POSTULACION, estado: "ACEPTADA" } },
    });
    montar(<DetallePostulacion />, { fetch: api.fetch, usuario: ARRENDADOR, ruta, patron });
    expect(await screen.findByRole("heading", { name: "María Fernanda Ruiz" })).toBeInTheDocument();
    expect(screen.getByRole("meter", { name: "Puntaje BEMANI" })).toHaveAttribute("value", "82");
    expect(screen.getByText("Recomendado")).toBeInTheDocument();
    expect(screen.getByText("Tiene un contrato en mora.")).toBeInTheDocument();
    expect(screen.getByText("Verificado por un administrador")).toBeInTheDocument();
    expect(screen.getByText("Canon / ingreso").nextElementSibling).toHaveTextContent("24 %");

    const aceptar = await screen.findByRole("button", { name: "Aceptar postulante" });
    await waitFor(() => expect(aceptar).toBeEnabled());
    await userEvent.click(aceptar);
    await waitFor(() =>
      expect(api.peticiones.find((p) => p.metodo === "POST")?.cuerpo).toEqual({ decision: "ACEPTADA" }),
    );
  });

  it("no deja aceptar sin verificación completa y rechaza con motivo", async () => {
    const pendiente = {
      ...POSTULACION,
      documentos: [],
      puntaje: { ...PUNTAJE, total: 40, nivel: "BAJO", verificacion: "PENDIENTE", sugerencias: [] },
    };
    const api = apiFalsa({
      ...base,
      [`GET /v1/postulaciones/${POSTULACION.id}`]: { json: pendiente },
      [`POST /v1/postulaciones/${POSTULACION.id}/decision`]: { json: { ...pendiente, estado: "RECHAZADA" } },
    });
    montar(<DetallePostulacion />, { fetch: api.fetch, usuario: ARRENDADOR, ruta, patron });
    expect(await screen.findByText("El postulante todavía no sube documentos.")).toBeInTheDocument();
    expect(screen.getByText("Sin sugerencias por ahora.")).toBeInTheDocument();
    const aceptar = await screen.findByRole("button", { name: "Aceptar postulante" });
    expect(aceptar).toBeDisabled();
    expect(screen.getByText(/Se acepta cuando sus documentos obligatorios/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Rechazar" }));
    const dialogo = screen.getByRole("dialog", { name: "Rechazar postulación" });
    await userEvent.type(within(dialogo).getByLabelText("Motivo (opcional)"), "Ingreso insuficiente");
    await userEvent.click(within(dialogo).getByRole("button", { name: "Rechazar" }));
    await waitFor(() =>
      expect(api.peticiones.find((p) => p.metodo === "POST")?.cuerpo).toEqual({
        decision: "RECHAZADA",
        motivo: "Ingreso insuficiente",
      }),
    );
  });

  it("deja al postulante subir documentos o retirar la postulación", async () => {
    const api = apiFalsa({
      ...base,
      [`GET /v1/postulaciones/${POSTULACION.id}`]: {
        json: { ...POSTULACION, ingresoMensual: { monto: "1900.00", moneda: "USD" } },
      },
      [`GET /v1/inmuebles/${INMUEBLE.id}`]: { json: INMUEBLE },
      [`POST /v1/postulaciones/${POSTULACION.id}/retiro`]: { json: { ...POSTULACION, estado: "RETIRADA" } },
    });
    montar(<DetallePostulacion />, { fetch: api.fetch, usuario: ARRENDATARIO, ruta, patron });
    expect(await screen.findByRole("heading", { name: "Mi postulación" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Subir mis documentos" })).toBeInTheDocument();
    expect(screen.getByText("Trabajo cerca de la torre.", { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Aceptar postulante" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retirar postulación" }));
    await waitFor(() =>
      expect(api.peticiones.some((p) => p.metodo === "POST" && p.ruta.endsWith("/retiro"))).toBe(true),
    );
  });

  it("muestra el motivo de una decisión tomada", async () => {
    const api = apiFalsa({
      ...base,
      [`GET /v1/postulaciones/${POSTULACION.id}`]: {
        json: { ...POSTULACION, estado: "RECHAZADA", motivoDecision: "Se eligió a otro postulante." },
      },
    });
    montar(<DetallePostulacion />, { fetch: api.fetch, usuario: ARRENDADOR, ruta, patron });
    expect(await screen.findByText("Motivo: Se eligió a otro postulante.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Aceptar postulante" })).not.toBeInTheDocument();
    // Con la postulación rechazada, el dueño ya no abre sus documentos (ADR 0029).
    expect(screen.queryByRole("button", { name: /^Ver documento/ })).not.toBeInTheDocument();
  });

  it("deja al dueño del inmueble abrir los documentos del postulante", async () => {
    const api = apiFalsa({
      ...base,
      "GET /v1/documentos/d-2/archivo": { archivo: "%PDF-1.7", tipo: "application/pdf" },
      "GET /v1/documentos/d-1/archivo": { archivo: "png", tipo: "image/png" },
    });
    montar(<DetallePostulacion />, { fetch: api.fetch, usuario: ARRENDADOR, ruta, patron });
    await userEvent.click(await screen.findByRole("button", { name: "Ver documento: Rol de pagos" }));
    const visor = screen.getByRole("dialog", { name: "Rol de pagos" });
    expect(await within(visor).findByTitle("Archivo: Rol de pagos")).toHaveAttribute(
      "src",
      expect.stringMatching(/^blob:/),
    );
    expect(within(visor).getByRole("link", { name: "Descargar" })).toHaveAttribute(
      "download",
      "rol_de_pagos.pdf",
    );
    await userEvent.click(within(visor).getByRole("button", { name: "Cerrar" }));

    await userEvent.click(screen.getByRole("button", { name: "Ver documento: Cédula de identidad" }));
    expect(await screen.findByRole("img", { name: "Archivo: Cédula de identidad" })).toBeInTheDocument();
    expect(api.peticiones.filter((p) => p.ruta.endsWith("/archivo")).map((p) => p.ruta)).toEqual([
      "/v1/documentos/d-2/archivo",
      "/v1/documentos/d-1/archivo",
    ]);
  });

  it("explica por qué no se puede abrir un documento", async () => {
    const api = apiFalsa(base);
    montar(<DetallePostulacion />, { fetch: api.fetch, usuario: ARRENDADOR, ruta, patron });
    await userEvent.click(await screen.findByRole("button", { name: "Ver documento: Rol de pagos" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("no muestra los archivos al auditor", async () => {
    const api = apiFalsa({
      ...base,
      [`GET /v1/inmuebles/${INMUEBLE.id}`]: { json: INMUEBLE },
    });
    montar(<DetallePostulacion />, {
      fetch: api.fetch,
      usuario: { id: "u-auditor", rol: "AUDITOR" },
      ruta,
      patron,
    });
    expect(await screen.findByText("Documentos del postulante")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Ver documento/ })).not.toBeInTheDocument();
  });
});

describe("verificación manual", () => {
  const resumen = (id: string, revision: number, externalPropertyId: string) => ({
    ...EXPEDIENTE,
    id,
    externalPropertyId,
    documentos: { total: 2, porEstado: { ATESTADO: 1, REVISION_HUMANA: revision } },
    creadoEn: "2026-11-05T09:00:00Z",
    actualizadoEn: "2026-11-05T11:00:00Z",
  });

  it("lista al administrador los expedientes con documentos que la IA no confirmó", async () => {
    const api = apiFalsa({
      "GET /v1/expedientes": pagina([
        resumen(EXPEDIENTE.id, 1, "catalogo-1"),
        resumen("66666666-6666-4666-8666-666666666666", 0, "bemani-torre-b-204"),
        resumen("77777777-7777-4777-8777-777777777777", 2, "bemani-torre-c-301"),
      ]),
      "GET /v1/postulaciones": pagina([POSTULACION]),
    });
    montar(<VerificacionManual />, { fetch: api.fetch, usuario: ADMIN });
    expect(await screen.findByText(`María Fernanda Ruiz · ${INMUEBLE.titulo}`)).toBeInTheDocument();
    expect(screen.getByText("bemani-torre-c-301")).toBeInTheDocument();
    expect(screen.queryByText("bemani-torre-b-204")).not.toBeInTheDocument();
    expect(screen.getByText("2 por verificar")).toBeInTheDocument();
    expect(api.peticiones.find((p) => p.ruta.startsWith("/v1/postulaciones"))?.ruta).toContain(
      "estado=ENVIADA",
    );
  });

  it("muestra la bandeja vacía", async () => {
    const api = apiFalsa({
      "GET /v1/expedientes": pagina([]),
      "GET /v1/postulaciones": pagina([]),
    });
    montar(<VerificacionManual />, { fetch: api.fetch, usuario: ADMIN });
    expect(await screen.findByText("No hay documentos por verificar")).toBeInTheDocument();
  });

  it("es solo para el administrador", async () => {
    const api = apiFalsa({ "GET /v1/expedientes": pagina([]) });
    montar(<VerificacionManual />, { fetch: api.fetch, usuario: ARRENDADOR });
    expect(screen.getByText("La verificación manual es tarea del administrador.")).toBeInTheDocument();
  });
});
