import {
  type EntradaDirectorio,
  ModuloGobernanza,
  ROLES_GOBERNANZA,
  type RolGobernanza,
} from "@gobernanza/ui";
import { Building2, Home, KeyRound, Megaphone, ShieldOff } from "lucide-react";
import { useState } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { configuracion } from "../configuracion";
import { USUARIOS_SIMULADOS } from "../simulador/estado";

/**
 * Roles de la plataforma BEMANI y el rol de gobernanza que les corresponde. En la integración real lo escribe un
 * *custom access token hook* de Supabase en `app_metadata.gobernanza_role`, leyendo el perfil del backend de BEMANI.
 */
export const MAPEO_ROLES: ReadonlyArray<{
  readonly bemani: string;
  readonly etiqueta: string;
  readonly gobernanza: RolGobernanza | null;
}> = [
  { bemani: "admin", etiqueta: "Administrador", gobernanza: "ADMIN" },
  { bemani: "block_president", etiqueta: "Presidente de bloque", gobernanza: "AUDITOR" },
  { bemani: "resident", etiqueta: "Residente propietario", gobernanza: "ARRENDADOR" },
  { bemani: "tenant", etiqueta: "Arrendatario", gobernanza: "ARRENDATARIO" },
  { bemani: "security", etiqueta: "Guardia de seguridad", gobernanza: null },
];

export interface PropiedadesMaqueta {
  readonly baseUrl: string;
  readonly fetch?: (peticion: Request) => Promise<Response>;
  /** Modo simulado: la maqueta cambia de usuario sola. En la pila local usa la sesión de la consola. */
  readonly simulado: boolean;
  readonly sesionLocal?: {
    readonly id: string;
    readonly rol: RolGobernanza | null;
    readonly correo: string;
    readonly obtenerToken: () => Promise<string>;
  };
  readonly directorio?: (texto: string) => Promise<readonly EntradaDirectorio[]>;
}

type Vista = "inicio" | "avisos" | "gobernanza";

/**
 * Maqueta de una plataforma anfitriona como BEMANI: navega con un estado y un `switch`, sin React Router, y monta
 * el módulo de gobernanza como una vista más dentro de su propio `MemoryRouter`. Se renderiza en una raíz de React
 * aparte para que nada del enrutador de la consola llegue hasta aquí, igual que en la plataforma real.
 */
export function MaquetaBemani(props: PropiedadesMaqueta) {
  const [vista, setVista] = useState<Vista>("inicio");
  const [perfil, setPerfil] = useState(() =>
    props.simulado
      ? "admin"
      : (MAPEO_ROLES.find((m) => m.gobernanza === props.sesionLocal?.rol)?.bemani ?? "security"),
  );
  const fila = MAPEO_ROLES.find((m) => m.bemani === perfil) ?? MAPEO_ROLES[0];
  const rol = fila?.gobernanza ?? null;
  const simulado = rol ? USUARIOS_SIMULADOS.find((u) => u.rol === rol) : undefined;
  const nombre = props.simulado ? simulado?.correo : props.sesionLocal?.correo;
  const usuario = {
    id: (props.simulado ? simulado?.id : props.sesionLocal?.id) ?? "",
    rol,
    ...(nombre ? { nombre } : {}),
  };
  const obtenerToken = props.simulado
    ? async () => `simulado.${rol ?? "SIN_ROL"}`
    : (props.sesionLocal?.obtenerToken ?? (async () => ""));

  const menu: ReadonlyArray<{ id: Vista; texto: string; icono: typeof Home }> = [
    { id: "inicio", texto: "Inicio", icono: Home },
    { id: "avisos", texto: "Avisos", icono: Megaphone },
    { id: "gobernanza", texto: "Arriendos con IA", icono: KeyRound },
  ];

  return (
    <section
      aria-label="Maqueta de la plataforma anfitriona"
      className="overflow-hidden rounded-xl border border-stone-300 bg-stone-50 text-stone-800 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 bg-white px-4 py-3">
        <p className="flex items-center gap-2 text-sm font-semibold text-stone-900">
          <Building2 className="size-5 text-emerald-700" /> Plataforma del condominio
          <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-500">
            maqueta
          </span>
        </p>
        <label className="flex items-center gap-2 text-xs text-stone-600">
          Usuario de la plataforma
          <select
            value={perfil}
            disabled={!props.simulado}
            onChange={(e) => setPerfil(e.target.value)}
            className="rounded-md border border-stone-300 bg-white px-2 py-1 text-xs text-stone-900"
          >
            {MAPEO_ROLES.map((m) => (
              <option key={m.bemani} value={m.bemani}>
                {m.etiqueta} ({m.bemani})
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="grid md:grid-cols-[13rem_1fr]">
        <nav
          aria-label="Menú de la plataforma"
          className="border-b border-stone-200 bg-white p-2 md:border-r md:border-b-0"
        >
          {menu.map(({ id, texto, icono: Icono }) => (
            <button
              key={id}
              type="button"
              onClick={() => setVista(id)}
              aria-current={vista === id ? "page" : undefined}
              className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm ${vista === id ? "bg-emerald-50 font-medium text-emerald-800" : "text-stone-600 hover:bg-stone-100"}`}
            >
              <Icono className="size-4" /> {texto}
            </button>
          ))}
        </nav>
        <div className="min-w-0 p-4 sm:p-6">
          {vista === "inicio" && (
            <div className="space-y-3 text-sm text-stone-700">
              <p className="text-base font-semibold text-stone-900">
                Así se ve el módulo dentro de la plataforma
              </p>
              <p>
                Esta plataforma no usa rutas con URL: cada pantalla es un caso de un <code>switch</code>, como
                en BEMANI. El módulo entra como un caso más, «Arriendos con IA», sin cambiar el resto.
              </p>
              <p>
                Elija un usuario arriba y abra «Arriendos con IA». El rol de la plataforma se traduce al rol
                de gobernanza: hoy, <strong>{fila?.etiqueta}</strong> entra como{" "}
                <strong>{rol ? ROLES_GOBERNANZA[rol] : "sin acceso al módulo"}</strong>.
              </p>
            </div>
          )}
          {vista === "avisos" && (
            <p className="text-sm text-stone-500">Pantalla propia de la plataforma; el módulo no la toca.</p>
          )}
          {vista === "gobernanza" &&
            (rol ? (
              // `key` vuelve a montar el módulo al cambiar de usuario: su caché es por sesión.
              <MemoryRouter key={perfil} initialEntries={["/gobernanza"]}>
                <Routes>
                  <Route
                    path="/gobernanza/*"
                    element={
                      <ModuloGobernanza
                        pagosHabilitados={configuracion.pagosHabilitados}
                        api={{
                          baseUrl: props.baseUrl,
                          obtenerToken,
                          ...(props.fetch ? { fetch: props.fetch } : {}),
                        }}
                        usuario={usuario}
                        {...(props.directorio ? { directorio: props.directorio } : {})}
                      />
                    }
                  />
                </Routes>
              </MemoryRouter>
            ) : (
              <p className="flex items-start gap-2 text-sm text-stone-600">
                <ShieldOff className="mt-0.5 size-4 shrink-0 text-stone-400" />
                Este rol no tiene un rol de gobernanza: la plataforma oculta la opción y la API respondería
                403.
              </p>
            ))}
        </div>
      </div>
    </section>
  );
}
