import { ROLES_GOBERNANZA } from "@gobernanza/ui";
import { Plug } from "lucide-react";
import { StrictMode, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { configuracion } from "../configuracion";
import { MAPEO_ROLES, MaquetaBemani, type PropiedadesMaqueta } from "../maqueta/MaquetaBemani";
import { useSesion } from "../sesion/sesion";

/**
 * Prueba de integrabilidad: el módulo montado dentro de una maqueta de la plataforma anfitriona. La maqueta vive en
 * una raíz de React aparte porque React Router no admite un enrutador dentro de otro, y la consola ya tiene el suyo.
 */
export function Bemani() {
  const { sesion, modo } = useSesion();
  const contenedor = useRef<HTMLDivElement>(null);
  const raiz = useRef<Root | null>(null);

  useEffect(() => {
    if (!contenedor.current) return;
    // Un nodo propio por raíz: en StrictMode el efecto corre dos veces y la raíz anterior se desmonta después.
    const nodo = document.createElement("div");
    contenedor.current.appendChild(nodo);
    const nueva = createRoot(nodo);
    raiz.current = nueva;
    return () => {
      raiz.current = null;
      // Desmontar en la siguiente vuelta: React no permite desmontar una raíz mientras renderiza otra.
      setTimeout(() => {
        nueva.unmount();
        nodo.remove();
      }, 0);
    };
  }, []);

  useEffect(() => {
    if (!sesion || !raiz.current) return;
    const propiedades: PropiedadesMaqueta = {
      baseUrl: configuracion.apiUrl,
      simulado: modo === "simulado",
      directorio: sesion.directorio,
      ...(sesion.fetch ? { fetch: sesion.fetch } : {}),
      ...(modo === "simulado"
        ? {}
        : {
            sesionLocal: {
              id: sesion.usuario.id,
              rol: sesion.usuario.rol,
              correo: sesion.usuario.correo,
              obtenerToken: sesion.obtenerToken,
            },
          }),
    };
    raiz.current.render(
      <StrictMode>
        <MaquetaBemani key={`${modo}:${sesion.usuario.id}`} {...propiedades} />
      </StrictMode>,
    );
  }, [sesion, modo]);

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <p className="text-xs font-semibold tracking-widest text-sky-700 uppercase">Integrabilidad</p>
        <h1 className="text-2xl font-semibold text-slate-900">Así se monta en BEMANI</h1>
        <p className="max-w-3xl text-sm text-slate-600">
          BEMANI es una aplicación React sin rutas con URL. Abajo, una maqueta con esa misma forma monta el
          paquete <code>@gobernanza/ui</code> como una pantalla más, con su propio <code>MemoryRouter</code>,
          y traduce el rol de cada usuario de la plataforma al rol de gobernanza.
        </p>
      </header>

      <div ref={contenedor} />

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">Traducción de roles</h2>
          <table className="mt-3 w-full text-left text-sm">
            <thead className="text-xs text-slate-500">
              <tr>
                <th className="py-1.5 font-medium">Rol en BEMANI</th>
                <th className="py-1.5 font-medium">Rol de gobernanza</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {MAPEO_ROLES.map((m) => (
                <tr key={m.bemani}>
                  <td className="py-1.5">
                    {m.etiqueta} <code className="text-xs text-slate-500">{m.bemani}</code>
                  </td>
                  <td className="py-1.5">{m.gobernanza ? ROLES_GOBERNANZA[m.gobernanza] : "Sin acceso"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-slate-500">
            El presidente de bloque entra como auditor, de solo lectura, hasta que el módulo admita un
            administrador acotado a su bloque.
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <Plug className="size-5 text-sky-600" /> Lo que cambia en la plataforma
          </h2>
          <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-950 p-4 text-xs leading-relaxed text-slate-200">
            {`case "gobernanza":
  return (
    <MemoryRouter initialEntries={["/gobernanza"]}>
      <Routes>
        <Route path="/gobernanza/*" element={
          <ModuloGobernanza
pagosHabilitados={configuracion.pagosHabilitados}
            api={{ baseUrl, obtenerToken }}
            usuario={{ id, rol: jwt.gobernanza_role }}
          />
        } />
      </Routes>
    </MemoryRouter>
  );`}
          </pre>
          <p className="mt-3 text-xs text-slate-500">
            Además: un hook de Supabase que agrega <code>gobernanza_role</code> al token, el origen de la
            plataforma en el CORS del gateway y, en el backend, el receptor del webhook firmado.
          </p>
        </div>
      </section>
    </div>
  );
}
