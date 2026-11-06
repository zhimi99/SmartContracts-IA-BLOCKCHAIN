import type { EstadoExpediente, ResumenExpediente } from "@gobernanza/sdk";
import { ChevronRight, FilePlus2, FolderOpen, ScrollText, Search } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router";
import { EstadoExpedienteInsignia } from "../componentes/estados";
import { AvisoError, Boton, Campo, Cargando, Dialogo, Insignia, Tarjeta, Vacio } from "../componentes/ui";
import { useGobernanza } from "../contexto";
import { useCrearExpediente, useExpedientes } from "../datos/consultas";
import { ESTADOS_EXPEDIENTE, formatearFechaHora, ROLES_PARTE } from "../formato";
import { useRutas } from "../rutas";

const ESTADOS = Object.keys(ESTADOS_EXPEDIENTE) as EstadoExpediente[];

/** Bandeja de expedientes visibles para el usuario (GET /v1/expedientes), con filtros y creación. */
export function Bandeja() {
  const { usuario } = useGobernanza();
  const [estado, setEstado] = useState<EstadoExpediente | "">("");
  const [busqueda, setBusqueda] = useState("");
  const [inmueble, setInmueble] = useState("");
  const [creando, setCreando] = useState(false);
  const consulta = useExpedientes({
    ...(estado ? { estado } : {}),
    ...(inmueble ? { externalPropertyId: inmueble } : {}),
  });
  const items = consulta.data?.pages.flatMap((p) => p.items) ?? [];
  const puedeCrear = usuario.rol === "ADMIN" || usuario.rol === "ARRENDADOR";

  const buscar = (e: FormEvent) => {
    e.preventDefault();
    setInmueble(busqueda.trim());
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Expedientes de arrendamiento</h1>
          <p className="mt-1 text-sm text-slate-500">
            Cada expediente reúne las partes, sus documentos validados con IA y el contrato inteligente.
          </p>
        </div>
        {puedeCrear && (
          <Boton icono={<FilePlus2 className="size-4" />} onClick={() => setCreando(true)}>
            Nuevo expediente
          </Boton>
        )}
      </div>

      <Tarjeta>
        <div className="flex flex-wrap items-end gap-3">
          <form onSubmit={buscar} className="flex min-w-64 flex-1 items-end gap-2">
            <div className="flex-1">
              <Campo etiqueta="Inmueble (id en la plataforma)">
                {(p) => (
                  <input
                    {...p}
                    value={busqueda}
                    onChange={(e) => setBusqueda(e.target.value)}
                    placeholder="bemani-torre-a-101"
                  />
                )}
              </Campo>
            </div>
            <Boton type="submit" variante="secundario" icono={<Search className="size-4" />}>
              Buscar
            </Boton>
          </form>
          <div className="w-52">
            <Campo etiqueta="Estado">
              {(p) => (
                <select
                  {...p}
                  value={estado}
                  onChange={(e) => setEstado(e.target.value as EstadoExpediente | "")}
                >
                  <option value="">Todos</option>
                  {ESTADOS.map((e) => (
                    <option key={e} value={e}>
                      {ESTADOS_EXPEDIENTE[e]}
                    </option>
                  ))}
                </select>
              )}
            </Campo>
          </div>
        </div>
      </Tarjeta>

      <AvisoError error={consulta.error} />
      {consulta.isPending ? (
        <Cargando texto="Cargando expedientes…" />
      ) : items.length === 0 ? (
        <Vacio icono={<FolderOpen className="size-8" />} titulo="No hay expedientes que mostrar">
          {puedeCrear
            ? "Cree el primero con «Nuevo expediente»."
            : "Cuando le inviten a un expediente aparecerá aquí."}
        </Vacio>
      ) : (
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          {items.map((item) => (
            <FilaExpediente key={item.id} item={item} />
          ))}
        </ul>
      )}
      {consulta.hasNextPage && (
        <div className="flex justify-center">
          <Boton
            variante="secundario"
            cargando={consulta.isFetchingNextPage}
            onClick={() => consulta.fetchNextPage()}
          >
            Cargar más
          </Boton>
        </div>
      )}
      <DialogoNuevoExpediente abierto={creando} alCerrar={() => setCreando(false)} />
    </div>
  );
}

function FilaExpediente({ item }: { readonly item: ResumenExpediente }) {
  const rutas = useRutas();
  const { porEstado, total } = item.documentos;
  return (
    <li>
      <Link
        to={rutas.expediente(item.id)}
        className="flex flex-wrap items-center gap-4 px-5 py-4 transition-colors hover:bg-slate-50"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate font-medium text-slate-900">{item.externalPropertyId}</span>
            <EstadoExpedienteInsignia estado={item.estado} />
            {item.contratoId && (
              <Insignia tono="marca" icono={<ScrollText className="size-3" />}>
                Contrato
              </Insignia>
            )}
          </div>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
            <span>{item.partes.map((p) => ROLES_PARTE[p.rol]).join(" · ") || "Sin partes"}</span>
            <span>Creado {formatearFechaHora(item.creadoEn)}</span>
            <span>Política v{item.policyVersion}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Insignia>{total} documentos</Insignia>
          {(porEstado.ATESTADO ?? 0) > 0 && <Insignia tono="exito">{porEstado.ATESTADO} atestados</Insignia>}
          {(porEstado.REVISION_HUMANA ?? 0) > 0 && (
            <Insignia tono="aviso">{porEstado.REVISION_HUMANA} en revisión</Insignia>
          )}
          {(porEstado.RECHAZADO ?? 0) > 0 && (
            <Insignia tono="peligro">{porEstado.RECHAZADO} rechazados</Insignia>
          )}
        </div>
        <ChevronRight className="size-4 text-slate-400" aria-hidden />
      </Link>
    </li>
  );
}

function DialogoNuevoExpediente({
  abierto,
  alCerrar,
}: {
  readonly abierto: boolean;
  readonly alCerrar: () => void;
}) {
  const [inmueble, setInmueble] = useState("");
  const crear = useCrearExpediente();
  const navegar = useNavigate();
  const rutas = useRutas();
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    crear.mutate(
      { externalPropertyId: inmueble.trim() },
      {
        onSuccess: (expediente) => {
          alCerrar();
          setInmueble("");
          navegar(rutas.expediente(expediente.id));
        },
      },
    );
  };
  return (
    <Dialogo
      abierto={abierto}
      alCerrar={alCerrar}
      titulo="Nuevo expediente"
      descripcion="El arrendador que lo crea queda como su primera parte. Luego invita al arrendatario."
    >
      <form onSubmit={enviar} className="space-y-4">
        <Campo
          etiqueta="Id del inmueble en la plataforma"
          ayuda="Por ejemplo, el id de la propiedad en BEMANI."
        >
          {(p) => (
            <input
              {...p}
              required
              maxLength={128}
              value={inmueble}
              onChange={(e) => setInmueble(e.target.value)}
              placeholder="bemani-torre-a-101"
            />
          )}
        </Campo>
        <AvisoError error={crear.error} />
        <div className="flex justify-end gap-2">
          <Boton variante="secundario" onClick={alCerrar}>
            Cancelar
          </Boton>
          <Boton type="submit" cargando={crear.isPending} disabled={!inmueble.trim()}>
            Crear expediente
          </Boton>
        </div>
      </form>
    </Dialogo>
  );
}
