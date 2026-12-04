import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { ProveedorGobernanza } from "../contexto";
import type { UsuarioGobernanza } from "../tipos";
import { FORMULARIO } from "./preparar";

export interface PeticionRegistrada {
  readonly metodo: string;
  readonly ruta: string;
  readonly cabeceras: Headers;
  readonly cuerpo: unknown;
}

type Respuesta =
  | { status?: number; json: unknown }
  | { status?: number; archivo: string; tipo: string }
  | ((p: PeticionRegistrada) => { status?: number; json: unknown });

/** API falsa: responde según `"<MÉTODO> <ruta>"` y guarda las peticiones para comprobarlas. */
export function apiFalsa(rutas: Record<string, Respuesta>) {
  const peticiones: PeticionRegistrada[] = [];
  const fetch = async (peticion: Request): Promise<Response> => {
    const url = new URL(peticion.url);
    const tipo = peticion.headers.get("content-type") ?? "";
    const formulario = (peticion as Request & { [FORMULARIO]?: FormData })[FORMULARIO];
    const vacio = peticion.method === "GET" || (!formulario && peticion.body === null);
    const cuerpo = vacio
      ? undefined
      : (formulario ?? (tipo.includes("json") ? await peticion.json() : await peticion.formData()));
    const registrada = {
      metodo: peticion.method,
      ruta: url.pathname + url.search,
      cabeceras: peticion.headers,
      cuerpo,
    };
    peticiones.push(registrada);
    const clave = `${peticion.method} ${url.pathname}`;
    const definida = rutas[clave];
    if (!definida) {
      return Response.json(
        { type: "about:blank", title: "No encontrado", status: 404, detail: clave },
        { status: 404 },
      );
    }
    if (typeof definida !== "function" && "archivo" in definida) {
      // Un Blob de jsdom no sirve como cuerpo de la Response de Node: se responde con el texto.
      return new Response(definida.archivo, {
        status: definida.status ?? 200,
        headers: { "content-type": definida.tipo },
      });
    }
    const { status = 200, json } = typeof definida === "function" ? definida(registrada) : definida;
    return Response.json(json, {
      status,
      headers: status >= 400 ? { "content-type": "application/problem+json" } : {},
    });
  };
  return { fetch, peticiones };
}

export const ADMIN: UsuarioGobernanza = { id: "u-admin", rol: "ADMIN" };
export const ARRENDADOR: UsuarioGobernanza = { id: "u-arrendador", rol: "ARRENDADOR" };
export const ARRENDATARIO: UsuarioGobernanza = { id: "u-arrendatario", rol: "ARRENDATARIO" };

export function montar(
  contenido: ReactNode,
  {
    usuario = ADMIN,
    fetch,
    ruta = "/",
    patron = "*",
  }: {
    usuario?: UsuarioGobernanza;
    fetch: (p: Request) => Promise<Response>;
    ruta?: string;
    patron?: string;
  },
) {
  return render(
    <MemoryRouter initialEntries={[ruta]}>
      <ProveedorGobernanza
        api={{ baseUrl: "https://api.prueba", obtenerToken: () => "token-de-prueba", fetch }}
        usuario={usuario}
        exploradorUrl="https://explorador.prueba/"
        intervaloSeguimientoMs={50}
      >
        <Routes>
          <Route path={patron} element={contenido} />
        </Routes>
      </ProveedorGobernanza>
    </MemoryRouter>,
  );
}

const h = (c: string) => `0x${c.repeat(64)}`;

export const EXPEDIENTE = {
  id: "11111111-1111-4111-8111-111111111111",
  externalPropertyId: "bemani-torre-a-101",
  estado: "EN_VALIDACION",
  policyVersion: 1,
  partes: [
    { id: "p-1", externalUserId: "u-arrendador", rol: "ARRENDADOR", direccion: `0x${"a".repeat(40)}` },
    { id: "p-2", externalUserId: "u-arrendatario", rol: "ARRENDATARIO", direccion: `0x${"b".repeat(40)}` },
  ],
  documentos: [
    {
      id: "d-1",
      parteId: "p-1",
      tipo: "CEDULA",
      estado: "ATESTADO",
      sha256: h("1"),
      huella: h("2"),
      creadoEn: "2026-11-05T10:00:00Z",
      atestacion: { easUid: h("3"), txHash: h("4"), atestadaEn: "2026-11-05T10:01:00Z", revocada: false },
    },
    {
      id: "d-2",
      parteId: "p-2",
      tipo: "ROL_DE_PAGOS",
      estado: "REVISION_HUMANA",
      sha256: h("5"),
      huella: h("6"),
      creadoEn: "2026-11-05T11:00:00Z",
    },
  ],
  contratoId: null,
};

export const VALIDACION_REVISION = {
  id: "v-2",
  documentoId: "d-2",
  decision: "REVISION_HUMANA",
  score: 0.71,
  hallazgos: [
    {
      campo: "ingresoMensual",
      severidad: "ADVERTENCIA",
      mensaje: "El NER no confirma el ingreso",
      confianza: 0.58,
    },
  ],
  camposExtraidos: { ingresoMensual: "1450.00" },
  modelVersion: "qwen2.5vl:7b · política v3",
  revisionHumana: null,
};

export const CONTRATO = {
  id: "22222222-2222-4222-8222-222222222222",
  expedienteId: EXPEDIENTE.id,
  estado: "VALIDADO",
  canonMensual: { monto: "450.00", moneda: "USD" },
  deposito: { monto: "900.00", moneda: "USD" },
  inicio: "2026-11-01",
  fin: "2027-11-01",
  diaDePago: 5,
  politicaVersion: 1,
  calendario: [
    { periodo: "2026-11", vence: "2026-11-05" },
    { periodo: "2026-12", vence: "2026-12-05" },
  ],
  // Las pruebas de pagos y multas lo encienden; las del registro sin pagos (ADR 0030) lo apagan.
  pagosHabilitados: true,
  onChain: {
    leaseAddress: `0x${"c".repeat(40)}`,
    tokenId: "7",
    periodosPagados: 0,
    deuda: { monto: "0.00", moneda: "USD" },
    txHash: h("7"),
  },
  firmas: [{ rol: "ARRENDADOR", firmadoEn: "2026-11-05T12:00:00Z", txHash: h("8") }],
  solicitudesPendientes: [],
};
