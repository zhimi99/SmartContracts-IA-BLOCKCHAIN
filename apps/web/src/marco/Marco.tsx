import { ROLES_GOBERNANZA, type RolGobernanza } from "@gobernanza/ui";
import {
  Building2,
  ClipboardList,
  FileChartColumn,
  FolderKanban,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Plug,
  ScanSearch,
  UserCheck,
  X,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { NavLink } from "react-router";
import { useSesion } from "../sesion/sesion";

interface Enlace {
  readonly a: string;
  readonly texto: string;
  readonly icono: typeof Building2;
  readonly fin: boolean;
  readonly roles?: readonly RolGobernanza[];
}

const ENLACES: readonly Enlace[] = [
  { a: "/", texto: "Ecosistema", icono: LayoutDashboard, fin: true },
  { a: "/gobernanza/catalogo", texto: "Catálogo de arriendos", icono: Building2, fin: false },
  { a: "/gobernanza/postulaciones", texto: "Postulaciones", icono: ClipboardList, fin: false },
  {
    a: "/gobernanza/verificacion-manual",
    texto: "Verificación manual",
    icono: UserCheck,
    fin: true,
    roles: ["ADMIN"],
  },
  { a: "/gobernanza", texto: "Expedientes", icono: FolderKanban, fin: false },
  { a: "/gobernanza/verificar", texto: "Verificación pública", icono: ScanSearch, fin: false },
  { a: "/gobernanza/auditoria", texto: "Auditoría", icono: History, fin: false },
  { a: "/evidencia", texto: "Evidencia de la tesis", icono: FileChartColumn, fin: true },
  { a: "/bemani", texto: "Así se monta en BEMANI", icono: Plug, fin: true },
];

/** Rutas del módulo que no son la bandeja de expedientes, aunque cuelguen de `/gobernanza`. */
const OTRAS_DEL_MODULO = /\/gobernanza\/(verificar|auditoria|catalogo|postulaciones|verificacion-manual)/;

/** Marco de la consola: barra lateral con la marca, el usuario y el cambio rápido de rol. */
export function Marco({ children }: { readonly children: ReactNode }) {
  const [menu, setMenu] = useState(false);
  const { sesion } = useSesion();
  const rol = sesion?.usuario.rol ?? null;
  const enlaces = ENLACES.filter((e) => !e.roles || (rol !== null && e.roles.includes(rol)));
  return (
    <div className="min-h-dvh bg-slate-50">
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col bg-slate-950 text-slate-200 transition-transform lg:translate-x-0 ${menu ? "translate-x-0" : "-translate-x-full"}`}
      >
        <Marca />
        <nav className="flex-1 space-y-1 px-3 py-4" aria-label="Principal">
          {enlaces.map(({ a, texto, icono: Icono, fin }) => (
            <NavLink
              key={a}
              to={a}
              end={fin}
              onClick={() => setMenu(false)}
              className={({ isActive }) => {
                const activo = isActive && !(a === "/gobernanza" && OTRAS_DEL_MODULO.test(location.pathname));
                return `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${activo ? "bg-sky-500/15 text-sky-300" : "text-slate-400 hover:bg-white/5 hover:text-white"}`;
              }}
            >
              <Icono className="size-4" /> {texto}
            </NavLink>
          ))}
        </nav>
        <Usuario />
      </aside>
      {menu && (
        <button
          type="button"
          aria-label="Cerrar menú"
          className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden"
          onClick={() => setMenu(false)}
        />
      )}
      <div className="lg:pl-72">
        <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-slate-200 bg-white/80 px-4 py-3 backdrop-blur lg:hidden">
          <button
            type="button"
            onClick={() => setMenu((m) => !m)}
            className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100"
            aria-label="Menú"
          >
            {menu ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
          <span className="text-sm font-semibold text-slate-900">Gobernanza BEMANI</span>
        </header>
        <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</main>
      </div>
    </div>
  );
}

export function Marca({ compacta = false }: { readonly compacta?: boolean }) {
  return (
    <div className={`flex items-center gap-3 ${compacta ? "" : "border-b border-white/10 px-5 py-5"}`}>
      <img
        src={`${import.meta.env.BASE_URL}smartuz-logo.webp`}
        alt="Smartuz Digital Transformation"
        className="size-12 rounded-lg object-cover ring-1 ring-white/10"
      />
      <div className="min-w-0">
        <p className={`text-sm font-semibold ${compacta ? "text-slate-900" : "text-white"}`}>
          Gobernanza BEMANI
        </p>
        <p className={`text-xs ${compacta ? "text-slate-500" : "text-slate-400"}`}>
          IA + Blockchain · Smartuz
        </p>
      </div>
    </div>
  );
}

function Usuario() {
  const { sesion, cambiarRol, puedeCambiarRol, salir, modo } = useSesion();
  const [error, setError] = useState<string | null>(null);
  const [cambiando, setCambiando] = useState(false);
  if (!sesion) return null;
  const roles = Object.keys(ROLES_GOBERNANZA) as RolGobernanza[];
  return (
    <div className="space-y-3 border-t border-white/10 px-5 py-4">
      <div className="flex items-center justify-between gap-2">
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${modo === "simulado" ? "bg-amber-400/15 text-amber-300" : "bg-emerald-400/15 text-emerald-300"}`}
        >
          {modo === "simulado" ? "Modo simulado" : "Pila local"}
        </span>
        <button
          type="button"
          onClick={() => void salir()}
          className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white"
        >
          <LogOut className="size-3.5" /> Salir
        </button>
      </div>
      <div>
        <p className="truncate text-sm font-medium text-white" title={sesion.usuario.correo}>
          {sesion.usuario.correo}
        </p>
        <label className="mt-2 block text-xs text-slate-400" htmlFor="rol-actual">
          Rol de gobernanza
        </label>
        <select
          id="rol-actual"
          value={sesion.usuario.rol ?? ""}
          disabled={!puedeCambiarRol || cambiando}
          onChange={(e) => {
            setError(null);
            setCambiando(true);
            cambiarRol(e.target.value as RolGobernanza)
              .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
              .finally(() => setCambiando(false));
          }}
          className="mt-1 block w-full rounded-md border-0 bg-white/5 px-2 py-1.5 text-sm text-white ring-1 ring-white/10 focus:ring-sky-500"
        >
          {roles.map((r) => (
            <option key={r} value={r} className="text-slate-900">
              {ROLES_GOBERNANZA[r]}
            </option>
          ))}
        </select>
        {error && <p className="mt-1 text-xs text-rose-300">{error}</p>}
      </div>
      <p className="text-[11px] leading-snug text-slate-500">
        Desarrollado por Smartuz, socio de desarrollo del software.
      </p>
    </div>
  );
}
