import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { ProveedorGobernanza } from "./contexto";
import { intervaloSinCambios } from "./datos/consultas";
import { ARRENDADOR, ARRENDATARIO, apiFalsa, EXPEDIENTE, VALIDACION_REVISION } from "./test/apoyo";
import type { UsuarioGobernanza } from "./tipos";
import { DetalleExpediente } from "./vistas/DetalleExpediente";

describe("cambio de sesión", () => {
  it("no deja a la vista los datos extraídos del usuario anterior", async () => {
    let usuarioActual = ARRENDATARIO;
    const api = apiFalsa({
      [`GET /v1/expedientes/${EXPEDIENTE.id}`]: { json: EXPEDIENTE },
      "GET /v1/documentos/d-2/validacion": () =>
        usuarioActual === ARRENDATARIO
          ? { json: VALIDACION_REVISION }
          : {
              status: 403,
              json: { type: "about:blank", title: "Prohibido", status: 403, detail: "No es parte" },
            },
    });
    const vista = (usuario: UsuarioGobernanza) => (
      <MemoryRouter>
        <ProveedorGobernanza
          api={{ baseUrl: "https://api.prueba", obtenerToken: () => "t", fetch: api.fetch }}
          usuario={usuario}
        >
          <DetalleExpediente expedienteId={EXPEDIENTE.id} />
        </ProveedorGobernanza>
      </MemoryRouter>
    );
    const { rerender } = render(vista(ARRENDATARIO));
    const propia = (await screen.findByText("Documentos del arrendatario")).closest("section") as HTMLElement;
    await userEvent.click(within(propia).getByRole("button", { name: /Resultado IA/ }));
    expect(await screen.findByText("1450.00")).toBeInTheDocument();

    usuarioActual = ARRENDADOR;
    rerender(vista(ARRENDADOR));
    expect(screen.queryByText("1450.00")).not.toBeInTheDocument();
    await screen.findByText("Documentos del arrendatario");
    await waitFor(() => expect(screen.queryByText("1450.00")).not.toBeInTheDocument());
  });
});

describe("sondeo de recursos en curso", () => {
  it("se espacia cuando el recurso no cambia y luego se detiene", () => {
    const dato = { estado: "PROCESANDO" };
    const clave = `prueba-${Math.random()}`;
    expect(intervaloSinCambios(clave, dato, 1000, 0)).toBe(1000);
    expect(intervaloSinCambios(clave, dato, 1000, 59_000)).toBe(1000);
    expect(intervaloSinCambios(clave, dato, 1000, 61_000)).toBe(5000);
    expect(intervaloSinCambios(clave, dato, 1000, 301_000)).toBe(false);
    // Un cambio del recurso vuelve al ritmo rápido.
    expect(intervaloSinCambios(clave, { estado: "APROBADO" }, 1000, 302_000)).toBe(1000);
  });
});
