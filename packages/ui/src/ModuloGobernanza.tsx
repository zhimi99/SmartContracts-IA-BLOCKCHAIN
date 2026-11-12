import { Building2, ClipboardList, FolderKanban, History, ScanSearch, UserCheck } from "lucide-react";
import type { ReactNode } from "react";
import { NavLink, Route, Routes, useLocation, useParams } from "react-router";
import { cx } from "./componentes/ui";
import { type PropiedadesProveedor, ProveedorGobernanza, useGobernanza } from "./contexto";
import { ProveedorRutas, useRutas } from "./rutas";
import { Auditoria } from "./vistas/Auditoria";
import { Bandeja } from "./vistas/Bandeja";
import { Catalogo } from "./vistas/Catalogo";
import { DetalleContrato } from "./vistas/DetalleContrato";
import { DetalleExpediente } from "./vistas/DetalleExpediente";
import { DetalleInmueble } from "./vistas/DetalleInmueble";
import { DetallePostulacion } from "./vistas/DetallePostulacion";
import { Postulaciones } from "./vistas/Postulaciones";
import { Verificacion } from "./vistas/Verificacion";
import { VerificacionManual } from "./vistas/VerificacionManual";

export interface PropiedadesModulo extends Omit<PropiedadesProveedor, "children"> {
  /** Pestañas propias del módulo; ocúltelas si el menú de la plataforma ya enlaza las rutas. */
  readonly navegacion?: boolean;
  /** Contenido extra para rutas no reconocidas dentro del módulo. */
  readonly noEncontrado?: ReactNode;
  /** Ruta donde está montado (por ejemplo `/gobernanza`); por omisión se deduce de la ruta con comodín. */
  readonly base?: string;
}

/**
 * Ruta base del módulo: la URL actual sin la parte que captura el comodín (`*`). Con `v7_relativeSplatPath`, las
 * rutas relativas dentro de un comodín se resuelven desde la URL completa, así que la base se calcula aparte.
 */
function useBase(): string {
  const { pathname } = useLocation();
  const resto = useParams()["*"] ?? "";
  const sinResto =
    resto && pathname.endsWith(resto) ? pathname.slice(0, pathname.length - resto.length) : pathname;
  return sinResto.replace(/\/+$/, "");
}

/**
 * El módulo completo, para montarlo bajo una ruta con comodín de la plataforma anfitriona:
 *
 * ```tsx
 * <Route path="/gobernanza/*" element={<ModuloGobernanza api={…} usuario={…} />} />
 * ```
 */
export function ModuloGobernanza({
  navegacion = true,
  noEncontrado,
  base: baseFija,
  ...config
}: PropiedadesModulo) {
  const deducida = useBase();
  const base = baseFija ?? deducida;
  return (
    <ProveedorGobernanza {...config}>
      <ProveedorRutas base={base}>
        <div className="space-y-6">
          {navegacion && <Navegacion />}
          <Routes>
            <Route index element={<Bandeja />} />
            <Route path="expedientes/:expedienteId" element={<DetalleExpediente />} />
            <Route path="contratos/:contratoId" element={<DetalleContrato />} />
            <Route path="verificar" element={<Verificacion />} />
            <Route path="verificar/:huella" element={<Verificacion />} />
            <Route path="auditoria" element={<Auditoria />} />
            <Route path="catalogo" element={<Catalogo />} />
            <Route path="catalogo/:inmuebleId" element={<DetalleInmueble />} />
            <Route path="postulaciones" element={<Postulaciones />} />
            <Route path="postulaciones/:postulacionId" element={<DetallePostulacion />} />
            <Route path="verificacion-manual" element={<VerificacionManual />} />
            <Route
              path="*"
              element={noEncontrado ?? <p className="text-sm text-slate-500">Página no encontrada.</p>}
            />
          </Routes>
        </div>
      </ProveedorRutas>
    </ProveedorGobernanza>
  );
}

function Navegacion() {
  const rutas = useRutas();
  const { usuario } = useGobernanza();
  const pestanas = [
    { a: rutas.catalogo, texto: "Catálogo", icono: Building2, fin: false },
    {
      a: rutas.postulaciones,
      texto: usuario.rol === "ARRENDATARIO" ? "Mis postulaciones" : "Postulaciones",
      icono: ClipboardList,
      fin: false,
    },
    ...(usuario.rol === "ADMIN"
      ? [{ a: rutas.verificacionManual, texto: "Verificación manual", icono: UserCheck, fin: false }]
      : []),
    { a: rutas.bandeja, texto: "Expedientes", icono: FolderKanban, fin: false },
    { a: rutas.verificar(), texto: "Verificación pública", icono: ScanSearch, fin: false },
    { a: rutas.auditoria(), texto: "Auditoría", icono: History, fin: false },
  ];
  return (
    <nav className="flex flex-wrap gap-1 border-b border-slate-200" aria-label="Módulo de gobernanza">
      {pestanas.map(({ a, texto, icono: Icono }) => (
        <NavLink
          key={a}
          to={a}
          end={a === rutas.bandeja}
          className={({ isActive }) =>
            cx(
              "-mb-px inline-flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium",
              isActive
                ? "border-sky-600 text-sky-700"
                : "border-transparent text-slate-500 hover:text-slate-800",
            )
          }
        >
          <Icono className="size-4" /> {texto}
        </NavLink>
      ))}
    </nav>
  );
}
