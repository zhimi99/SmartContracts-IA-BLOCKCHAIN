import type { CalidadArrendador, Inmueble, PublicarInmueble, TipoInmueble } from "@gobernanza/sdk";
import { Bath, BedDouble, Building2, Dog, Plus, Ruler, Sofa, Users } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router";
import { EstadoInmuebleInsignia, PortadaInmueble } from "../componentes/Puntaje";
import { AvisoError, Boton, Campo, Cargando, cx, Dialogo, Insignia, Tarjeta, Vacio } from "../componentes/ui";
import { useGobernanza } from "../contexto";
import { type FiltrosCatalogo, useInmuebles, usePublicarInmueble } from "../datos/consultas";
import {
  CALIDADES_ARRENDADOR,
  esMonto,
  formatearDinero,
  formatearFecha,
  hoy,
  TIPOS_INMUEBLE,
} from "../formato";
import { useRutas } from "../rutas";

const TIPOS = Object.keys(TIPOS_INMUEBLE) as TipoInmueble[];
const CALIDADES = Object.keys(CALIDADES_ARRENDADOR) as CalidadArrendador[];

/**
 * Catálogo de inmuebles en arriendo (GET /v1/inmuebles). El arrendatario navega y postula; el arrendador ve
 * además «Mis inmuebles», con sus postulaciones, y publica nuevos.
 */
export function Catalogo() {
  const { usuario } = useGobernanza();
  const esArrendador = usuario.rol === "ARRENDADOR";
  const [vista, setVista] = useState<"catalogo" | "propios">(esArrendador ? "propios" : "catalogo");
  const [tipo, setTipo] = useState<TipoInmueble | "">("");
  const [canon, setCanon] = useState("");
  const [habitaciones, setHabitaciones] = useState("");
  const [publicando, setPublicando] = useState(false);
  const filtros: FiltrosCatalogo = {
    ...(vista === "propios" ? { propios: true } : {}),
    ...(tipo ? { tipo } : {}),
    ...(esMonto(canon) ? { canonMaximo: canon.trim() } : {}),
    ...(habitaciones ? { habitacionesMinimas: Number(habitaciones) } : {}),
  };
  const consulta = useInmuebles(filtros);
  const items = consulta.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">
            {vista === "propios" ? "Mis inmuebles publicados" : "Inmuebles en arriendo"}
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {vista === "propios"
              ? "Publique sus departamentos o casas y revise quién quiere arrendarlos, con su puntaje BEMANI."
              : "Elija un inmueble y postule: sus documentos los valida la IA y, si no los confirma, un administrador."}
          </p>
        </div>
        {esArrendador && (
          <Boton icono={<Plus className="size-4" />} onClick={() => setPublicando(true)}>
            Publicar inmueble
          </Boton>
        )}
      </div>

      {esArrendador && (
        <div className="inline-flex rounded-lg bg-slate-100 p-1 text-sm" role="tablist">
          {(
            [
              ["propios", "Mis inmuebles"],
              ["catalogo", "Catálogo público"],
            ] as const
          ).map(([valor, texto]) => (
            <button
              key={valor}
              type="button"
              role="tab"
              aria-selected={vista === valor}
              onClick={() => setVista(valor)}
              className={cx(
                "rounded-md px-3 py-1.5 font-medium",
                vista === valor ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800",
              )}
            >
              {texto}
            </button>
          ))}
        </div>
      )}

      <Tarjeta>
        <div className="grid gap-3 sm:grid-cols-3">
          <Campo etiqueta="Tipo">
            {(p) => (
              <select {...p} value={tipo} onChange={(e) => setTipo(e.target.value as TipoInmueble | "")}>
                <option value="">Todos</option>
                {TIPOS.map((t) => (
                  <option key={t} value={t}>
                    {TIPOS_INMUEBLE[t]}
                  </option>
                ))}
              </select>
            )}
          </Campo>
          <Campo etiqueta="Canon máximo (USD)">
            {(p) => (
              <input
                {...p}
                inputMode="decimal"
                value={canon}
                onChange={(e) => setCanon(e.target.value)}
                placeholder="600"
              />
            )}
          </Campo>
          <Campo etiqueta="Habitaciones mínimas">
            {(p) => (
              <select {...p} value={habitaciones} onChange={(e) => setHabitaciones(e.target.value)}>
                <option value="">Cualquiera</option>
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n}+
                  </option>
                ))}
              </select>
            )}
          </Campo>
        </div>
      </Tarjeta>

      <AvisoError error={consulta.error} />
      {consulta.isPending ? (
        <Cargando texto="Cargando inmuebles…" />
      ) : items.length === 0 ? (
        <Vacio icono={<Building2 className="size-8" />} titulo="No hay inmuebles que mostrar">
          {vista === "propios" ? "Publique el primero con «Publicar inmueble»." : "Pruebe con otros filtros."}
        </Vacio>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((i) => (
            <TarjetaInmueble key={i.id} inmueble={i} />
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
      <DialogoPublicar abierto={publicando} alCerrar={() => setPublicando(false)} />
    </div>
  );
}

export function Caracteristicas({ inmueble }: { readonly inmueble: Inmueble }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
      <li className="inline-flex items-center gap-1">
        <BedDouble className="size-3.5" aria-hidden /> {inmueble.habitaciones} hab.
      </li>
      <li className="inline-flex items-center gap-1">
        <Bath className="size-3.5" aria-hidden /> {inmueble.banos} baño{inmueble.banos === 1 ? "" : "s"}
      </li>
      <li className="inline-flex items-center gap-1">
        <Ruler className="size-3.5" aria-hidden /> {inmueble.areaM2} m²
      </li>
      <li className="inline-flex items-center gap-1">
        <Users className="size-3.5" aria-hidden /> hasta {inmueble.capacidad}
      </li>
      {inmueble.amoblado && (
        <li className="inline-flex items-center gap-1">
          <Sofa className="size-3.5" aria-hidden /> Amoblado
        </li>
      )}
      {inmueble.admiteMascotas && (
        <li className="inline-flex items-center gap-1">
          <Dog className="size-3.5" aria-hidden /> Mascotas
        </li>
      )}
    </ul>
  );
}

function TarjetaInmueble({ inmueble: i }: { readonly inmueble: Inmueble }) {
  const rutas = useRutas();
  return (
    <li>
      <Link
        to={rutas.inmueble(i.id)}
        className="group block overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition hover:shadow-md"
      >
        <PortadaInmueble tipo={i.tipo} className="h-32">
          <span className="absolute top-3 left-3">
            <Insignia>{TIPOS_INMUEBLE[i.tipo]}</Insignia>
          </span>
          {(i.propio || i.estado !== "PUBLICADO") && (
            <span className="absolute top-3 right-3">
              <EstadoInmuebleInsignia estado={i.estado} />
            </span>
          )}
        </PortadaInmueble>
        <div className="space-y-2 p-4">
          <div className="flex items-start justify-between gap-2">
            <h2 className="font-medium text-slate-900 group-hover:text-sky-700">{i.titulo}</h2>
            <span className="shrink-0 text-right">
              <span className="block font-semibold text-slate-900">{formatearDinero(i.canonMensual)}</span>
              <span className="text-xs text-slate-500">al mes</span>
            </span>
          </div>
          <p className="text-xs text-slate-500">
            {i.sector} · {i.ciudad}
          </p>
          <Caracteristicas inmueble={i} />
          <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
            <span className="text-slate-500">
              {CALIDADES_ARRENDADOR[i.calidad]}
              {i.anunciante ? ` · ${i.anunciante}` : ""}
            </span>
            {i.postulaciones && (
              <Insignia tono={i.postulaciones.pendientes > 0 ? "info" : "neutro"}>
                {i.postulaciones.total} postulante{i.postulaciones.total === 1 ? "" : "s"}
                {i.postulaciones.pendientes > 0 ? ` · ${i.postulaciones.pendientes} por decidir` : ""}
              </Insignia>
            )}
            {i.miPostulacionId && <Insignia tono="marca">Ya postuló</Insignia>}
          </div>
          <p className="text-xs text-slate-400">Disponible desde {formatearFecha(i.disponibleDesde)}</p>
        </div>
      </Link>
    </li>
  );
}

const VACIO = {
  calidad: "PROPIETARIO" as CalidadArrendador,
  anunciante: "",
  titulo: "",
  descripcion: "",
  tipo: "DEPARTAMENTO" as TipoInmueble,
  sector: "",
  ciudad: "Cuenca",
  canon: "",
  deposito: "",
  habitaciones: "2",
  banos: "1",
  areaM2: "70",
  capacidad: "3",
  amoblado: false,
  admiteMascotas: false,
  disponibleDesde: hoy(),
};

/** Publicación de un inmueble (POST /v1/inmuebles) por un dueño, una inmobiliaria o un encargado. */
function DialogoPublicar({
  abierto,
  alCerrar,
}: {
  readonly abierto: boolean;
  readonly alCerrar: () => void;
}) {
  const [f, setF] = useState(VACIO);
  const { pagosHabilitados } = useGobernanza();
  const publicar = usePublicarInmueble();
  const navegar = useNavigate();
  const rutas = useRutas();
  const cambiar = <K extends keyof typeof VACIO>(clave: K, valor: (typeof VACIO)[K]) =>
    setF((previo) => ({ ...previo, [clave]: valor }));
  const valido =
    f.titulo.trim().length >= 5 &&
    f.descripcion.trim().length >= 10 &&
    f.sector.trim().length >= 2 &&
    esMonto(f.canon) &&
    Number(f.canon) > 0 &&
    (!pagosHabilitados || esMonto(f.deposito));

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    const datos: PublicarInmueble = {
      calidad: f.calidad,
      ...(f.calidad !== "PROPIETARIO" && f.anunciante.trim() ? { anunciante: f.anunciante.trim() } : {}),
      titulo: f.titulo.trim(),
      descripcion: f.descripcion.trim(),
      tipo: f.tipo,
      sector: f.sector.trim(),
      ciudad: f.ciudad.trim(),
      canonMensual: { monto: f.canon.trim(), moneda: "USD" },
      deposito: { monto: pagosHabilitados ? f.deposito.trim() : "0.00", moneda: "USD" },
      habitaciones: Number(f.habitaciones),
      banos: Number(f.banos),
      areaM2: Number(f.areaM2),
      capacidad: Number(f.capacidad),
      amoblado: f.amoblado,
      admiteMascotas: f.admiteMascotas,
      disponibleDesde: f.disponibleDesde,
    };
    publicar.mutate(datos, {
      onSuccess: (inmueble) => {
        alCerrar();
        setF(VACIO);
        navegar(rutas.inmueble(inmueble.id));
      },
    });
  };

  const numero = (
    clave: "habitaciones" | "banos" | "areaM2" | "capacidad",
    etiqueta: string,
    min: number,
    max: number,
  ) => (
    <Campo etiqueta={etiqueta}>
      {(p) => (
        <input
          {...p}
          type="number"
          min={min}
          max={max}
          required
          value={f[clave]}
          onChange={(e) => cambiar(clave, e.target.value)}
        />
      )}
    </Campo>
  );

  return (
    <Dialogo
      abierto={abierto}
      alCerrar={alCerrar}
      titulo="Publicar inmueble"
      descripcion="Queda visible en el catálogo. Nunca publique datos personales: los postulantes los entregan cifrados."
    >
      <form onSubmit={enviar} className="max-h-[70vh] space-y-4 overflow-y-auto pr-1">
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo etiqueta="Publica como">
            {(p) => (
              <select
                {...p}
                value={f.calidad}
                onChange={(e) => cambiar("calidad", e.target.value as CalidadArrendador)}
              >
                {CALIDADES.map((c) => (
                  <option key={c} value={c}>
                    {CALIDADES_ARRENDADOR[c]}
                  </option>
                ))}
              </select>
            )}
          </Campo>
          {f.calidad !== "PROPIETARIO" && (
            <Campo etiqueta="Inmobiliaria o encargado">
              {(p) => (
                <input
                  {...p}
                  maxLength={120}
                  value={f.anunciante}
                  onChange={(e) => cambiar("anunciante", e.target.value)}
                  placeholder="Inmobiliaria Los Andes"
                />
              )}
            </Campo>
          )}
        </div>
        <Campo etiqueta="Título">
          {(p) => (
            <input
              {...p}
              required
              minLength={5}
              maxLength={120}
              value={f.titulo}
              onChange={(e) => cambiar("titulo", e.target.value)}
              placeholder="Departamento de dos habitaciones con balcón"
            />
          )}
        </Campo>
        <Campo etiqueta="Descripción">
          {(p) => (
            <textarea
              {...p}
              required
              minLength={10}
              maxLength={2000}
              rows={3}
              value={f.descripcion}
              onChange={(e) => cambiar("descripcion", e.target.value)}
            />
          )}
        </Campo>
        <div className="grid gap-3 sm:grid-cols-3">
          <Campo etiqueta="Tipo">
            {(p) => (
              <select {...p} value={f.tipo} onChange={(e) => cambiar("tipo", e.target.value as TipoInmueble)}>
                {TIPOS.map((t) => (
                  <option key={t} value={t}>
                    {TIPOS_INMUEBLE[t]}
                  </option>
                ))}
              </select>
            )}
          </Campo>
          <Campo etiqueta="Sector o torre">
            {(p) => (
              <input
                {...p}
                required
                maxLength={120}
                value={f.sector}
                onChange={(e) => cambiar("sector", e.target.value)}
                placeholder="BEMANI · Torre A"
              />
            )}
          </Campo>
          <Campo etiqueta="Ciudad">
            {(p) => (
              <input
                {...p}
                required
                maxLength={80}
                value={f.ciudad}
                onChange={(e) => cambiar("ciudad", e.target.value)}
              />
            )}
          </Campo>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Campo etiqueta="Canon mensual (USD)">
            {(p) => (
              <input
                {...p}
                required
                inputMode="decimal"
                value={f.canon}
                onChange={(e) => cambiar("canon", e.target.value)}
                placeholder="450.00"
              />
            )}
          </Campo>
          {pagosHabilitados && (
            <Campo etiqueta="Depósito (USD)">
              {(p) => (
                <input
                  {...p}
                  required
                  inputMode="decimal"
                  value={f.deposito}
                  onChange={(e) => cambiar("deposito", e.target.value)}
                  placeholder="900.00"
                />
              )}
            </Campo>
          )}
          <Campo etiqueta="Disponible desde">
            {(p) => (
              <input
                {...p}
                type="date"
                required
                value={f.disponibleDesde}
                onChange={(e) => cambiar("disponibleDesde", e.target.value)}
              />
            )}
          </Campo>
        </div>
        <div className="grid gap-3 sm:grid-cols-4">
          {numero("habitaciones", "Habitaciones", 0, 10)}
          {numero("banos", "Baños", 1, 10)}
          {numero("areaM2", "Área (m²)", 10, 2000)}
          {numero("capacidad", "Ocupantes", 1, 20)}
        </div>
        <div className="flex flex-wrap gap-6 text-sm text-slate-700">
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={f.amoblado}
              onChange={(e) => cambiar("amoblado", e.target.checked)}
            />
            Amoblado
          </label>
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={f.admiteMascotas}
              onChange={(e) => cambiar("admiteMascotas", e.target.checked)}
            />
            Admite mascotas
          </label>
        </div>
        <AvisoError error={publicar.error} />
        <div className="flex justify-end gap-2">
          <Boton variante="secundario" onClick={alCerrar}>
            Cancelar
          </Boton>
          <Boton type="submit" cargando={publicar.isPending} disabled={!valido}>
            Publicar
          </Boton>
        </div>
      </form>
    </Dialogo>
  );
}
