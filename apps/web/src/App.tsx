import { ModuloGobernanza, ProveedorGobernanza, ProveedorRutas, Verificacion } from "@gobernanza/ui";
import { LoaderCircle } from "lucide-react";
import { Link, Navigate, Route, Routes } from "react-router";
import { configuracion } from "./configuracion";
import { Marca, Marco } from "./marco/Marco";
import { Bemani } from "./paginas/Bemani";
import { Ecosistema } from "./paginas/Ecosistema";
import { Evidencia } from "./paginas/Evidencia";
import { Ingreso } from "./paginas/Ingreso";
import { useSesion } from "./sesion/sesion";

const SIN_USUARIO = { id: "", rol: null };

export function App() {
  const { sesion, cargando, simulador, modo } = useSesion();
  if (cargando) {
    return (
      <div className="flex min-h-dvh items-center justify-center text-slate-500">
        <LoaderCircle className="size-6 animate-spin" aria-label="Cargando" />
      </div>
    );
  }
  if (!sesion) {
    // La verificación pública por QR no necesita sesión: GET /v1/verificar/{hash} es público.
    return (
      <Routes>
        <Route
          path="/gobernanza/verificar/*"
          element={
            <div className="min-h-dvh bg-slate-50">
              <header className="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-4">
                <Marca compacta />
                <Link to="/" className="text-sm font-medium text-sky-700 hover:underline">
                  Ingresar
                </Link>
              </header>
              <main className="px-4 py-8">
                <ProveedorGobernanza
                  api={{
                    baseUrl: configuracion.apiUrl,
                    obtenerToken: () => "",
                    ...(modo === "simulado" ? { fetch: simulador.fetch } : {}),
                  }}
                  usuario={SIN_USUARIO}
                >
                  <ProveedorRutas base="/gobernanza">
                    <Routes>
                      <Route path=":huella?" element={<Verificacion />} />
                    </Routes>
                  </ProveedorRutas>
                </ProveedorGobernanza>
              </main>
            </div>
          }
        />
        <Route path="*" element={<Ingreso />} />
      </Routes>
    );
  }
  return (
    <Marco>
      <Routes>
        <Route path="/" element={<Ecosistema />} />
        <Route path="/evidencia" element={<Evidencia />} />
        <Route path="/bemani" element={<Bemani />} />
        <Route
          path="/gobernanza/*"
          element={
            <ModuloGobernanza
              pagosHabilitados={configuracion.pagosHabilitados}
              navegacion={false}
              api={{
                baseUrl: configuracion.apiUrl,
                obtenerToken: sesion.obtenerToken,
                ...(sesion.fetch ? { fetch: sesion.fetch } : {}),
              }}
              usuario={sesion.usuario}
              // En el modo simulado no hay red Besu: los hashes se muestran sin enlace a Blockscout.
              {...(modo === "simulado" ? {} : { exploradorUrl: configuracion.exploradorUrl })}
              directorio={sesion.directorio}
            />
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Marco>
  );
}
