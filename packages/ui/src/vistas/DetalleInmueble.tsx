import type { Inmueble, Postulacion } from "@gobernanza/sdk";
import { ArrowLeft, ChevronRight, Pause, Play, Send, UserRound, Users } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import {
  AvisoDecisionHumana,
  EstadoInmuebleInsignia,
  EstadoPostulacionInsignia,
  IndicadorPuntaje,
  NivelInsignia,
  PortadaInmueble,
  VerificacionInsignia,
} from "../componentes/Puntaje";
import { AvisoError, Boton, Campo, Cargando, Dato, Tarjeta, Vacio } from "../componentes/ui";
import { useGobernanza } from "../contexto";
import { useCambiarEstadoInmueble, useInmueble, usePostulaciones, usePostular } from "../datos/consultas";
import {
  CALIDADES_ARRENDADOR,
  esMonto,
  formatearDinero,
  formatearFecha,
  formatearFechaHora,
  porcentaje,
  TIPOS_INMUEBLE,
} from "../formato";
import { useRutas } from "../rutas";
import { Caracteristicas } from "./Catalogo";

/** Ficha del inmueble: el arrendatario postula; su arrendador y la supervisión ven a los postulantes. */
export function DetalleInmueble() {
  const { inmuebleId = "" } = useParams();
  const { usuario, pagosHabilitados } = useGobernanza();
  const rutas = useRutas();
  const consulta = useInmueble(inmuebleId);
  if (consulta.isPending) return <Cargando texto="Cargando inmueble…" />;
  if (consulta.error) return <AvisoError error={consulta.error} />;
  const i = consulta.data;
  const supervisa = usuario.rol === "ADMIN" || usuario.rol === "AUDITOR";

  return (
    <div className="space-y-6">
      <Link
        to={rutas.catalogo}
        className="inline-flex items-center gap-1 text-sm text-sky-700 hover:underline"
      >
        <ArrowLeft className="size-4" /> Catálogo
      </Link>
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <PortadaInmueble tipo={i.tipo} className="h-40" />
        <div className="space-y-4 p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-semibold text-slate-900">{i.titulo}</h1>
                <EstadoInmuebleInsignia estado={i.estado} />
              </div>
              <p className="mt-1 text-sm text-slate-500">
                {TIPOS_INMUEBLE[i.tipo]} · {i.sector} · {i.ciudad}
              </p>
            </div>
            <div className="text-right">
              <p className="text-2xl font-semibold text-slate-900">{formatearDinero(i.canonMensual)}</p>
              <p className="text-xs text-slate-500">
                al mes{pagosHabilitados ? ` · depósito ${formatearDinero(i.deposito)}` : ""}
              </p>
            </div>
          </div>
          <Caracteristicas inmueble={i} />
          <p className="text-sm whitespace-pre-line text-slate-700">{i.descripcion}</p>
          <dl className="grid gap-4 sm:grid-cols-3">
            <Dato etiqueta="Publica">
              {CALIDADES_ARRENDADOR[i.calidad]}
              {i.anunciante ? ` · ${i.anunciante}` : ""}
            </Dato>
            <Dato etiqueta="Disponible desde">{formatearFecha(i.disponibleDesde)}</Dato>
            <Dato etiqueta="Publicado">{formatearFechaHora(i.publicadoEn)}</Dato>
          </dl>
          {(i.propio || usuario.rol === "ADMIN") && <AccionesArrendador inmueble={i} />}
        </div>
      </div>

      {usuario.rol === "ARRENDATARIO" && <Postular inmueble={i} />}
      {(i.propio || supervisa) && <Postulantes inmueble={i} />}
    </div>
  );
}

function AccionesArrendador({ inmueble }: { readonly inmueble: Inmueble }) {
  const cambiar = useCambiarEstadoInmueble(inmueble.id);
  if (inmueble.estado === "RESERVADO") {
    return (
      <p className="text-sm text-slate-500">
        Reservado para un postulante aceptado: el contrato sigue en su expediente.
      </p>
    );
  }
  const pausar = inmueble.estado === "PUBLICADO";
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Boton
        variante="secundario"
        icono={pausar ? <Pause className="size-4" /> : <Play className="size-4" />}
        cargando={cambiar.isPending}
        onClick={() => cambiar.mutate(pausar ? "PAUSADO" : "PUBLICADO")}
      >
        {pausar ? "Pausar publicación" : "Volver a publicar"}
      </Boton>
      <AvisoError error={cambiar.error} />
    </div>
  );
}

/** Lista de postulantes del inmueble ordenada por puntaje BEMANI, para decidir. */
function Postulantes({ inmueble }: { readonly inmueble: Inmueble }) {
  const consulta = usePostulaciones({ inmuebleId: inmueble.id });
  const items = [...(consulta.data?.pages.flatMap((p) => p.items) ?? [])].sort(
    (a, b) =>
      Number(b.estado === "ENVIADA") - Number(a.estado === "ENVIADA") || b.puntaje.total - a.puntaje.total,
  );
  return (
    <Tarjeta
      titulo="Personas que quieren arrendar"
      descripcion="Ordenadas por puntaje BEMANI. Abra cada postulación para ver el desglose y las sugerencias."
      icono={<Users className="size-5" />}
    >
      <AvisoError error={consulta.error} />
      {consulta.isPending ? (
        <Cargando texto="Cargando postulantes…" />
      ) : items.length === 0 ? (
        <Vacio icono={<UserRound className="size-8" />} titulo="Todavía no hay postulantes">
          Cuando un arrendatario postule aparecerá aquí con su puntaje.
        </Vacio>
      ) : (
        <ul className="-mx-5 divide-y divide-slate-100">
          {items.map((p) => (
            <FilaPostulante key={p.id} postulacion={p} />
          ))}
        </ul>
      )}
      <div className="mt-4">
        <AvisoDecisionHumana />
      </div>
    </Tarjeta>
  );
}

export function FilaPostulante({
  postulacion: p,
  conInmueble = false,
}: {
  readonly postulacion: Postulacion;
  readonly conInmueble?: boolean;
}) {
  const rutas = useRutas();
  return (
    <li>
      <Link
        to={rutas.postulacion(p.id)}
        className="flex flex-wrap items-center gap-4 px-5 py-3 transition-colors hover:bg-slate-50"
      >
        <IndicadorPuntaje puntaje={p.puntaje} tamano="sm" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-slate-900">
              {conInmueble ? p.inmueble.titulo : (p.nombrePostulante ?? "Postulante")}
            </span>
            <EstadoPostulacionInsignia estado={p.estado} />
            <NivelInsignia nivel={p.puntaje.nivel} />
          </div>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
            {conInmueble && p.nombrePostulante && <span>{p.nombrePostulante}</span>}
            {p.puntaje.relacionCanonIngreso !== null && (
              <span>Canon / ingreso {porcentaje(p.puntaje.relacionCanonIngreso)}</span>
            )}
            <span>
              {p.ocupantes} ocupante{p.ocupantes === 1 ? "" : "s"}
              {p.mascotas ? " · con mascotas" : ""}
            </span>
            <span>Postuló {formatearFechaHora(p.creadaEn)}</span>
          </div>
        </div>
        <VerificacionInsignia verificacion={p.puntaje.verificacion} />
        <ChevronRight className="size-4 text-slate-400" aria-hidden />
      </Link>
    </li>
  );
}

/** Formulario de postulación (POST /v1/inmuebles/{id}/postulaciones). */
function Postular({ inmueble }: { readonly inmueble: Inmueble }) {
  const rutas = useRutas();
  const navegar = useNavigate();
  const postular = usePostular(inmueble.id);
  const [f, setF] = useState({
    nombre: "",
    identificacion: "",
    ingreso: "",
    ocupantes: "1",
    mascotas: false,
    fechaIngreso: inmueble.disponibleDesde,
    mensaje: "",
  });
  const cambiar = <K extends keyof typeof f>(clave: K, valor: (typeof f)[K]) =>
    setF((previo) => ({ ...previo, [clave]: valor }));

  if (inmueble.miPostulacionId) {
    return (
      <Tarjeta titulo="Ya postuló a este inmueble" icono={<Send className="size-5" />}>
        <p className="text-sm text-slate-600">
          Siga su postulación y suba sus documentos desde su expediente.{" "}
          <Link
            to={rutas.postulacion(inmueble.miPostulacionId)}
            className="font-medium text-sky-700 hover:underline"
          >
            Ver mi postulación
          </Link>
        </p>
      </Tarjeta>
    );
  }
  if (inmueble.estado !== "PUBLICADO") return null;

  const valido =
    f.nombre.trim().length >= 3 && /^\d{10}(\d{3})?$/.test(f.identificacion) && esMonto(f.ingreso);
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    postular.mutate(
      {
        nombreDeclarado: f.nombre.trim(),
        identificacionDeclarada: f.identificacion,
        ingresoMensual: { monto: f.ingreso.trim(), moneda: "USD" },
        ocupantes: Number(f.ocupantes),
        mascotas: f.mascotas,
        fechaIngreso: f.fechaIngreso,
        ...(f.mensaje.trim() ? { mensaje: f.mensaje.trim() } : {}),
      },
      { onSuccess: (p) => navegar(rutas.postulacion(p.id)) },
    );
  };
  return (
    <Tarjeta
      titulo="Postular a este inmueble"
      descripcion="Sus datos se guardan cifrados y nunca llegan a la blockchain. Después subirá su cédula y su rol de pagos."
      icono={<Send className="size-5" />}
    >
      <form onSubmit={enviar} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo etiqueta="Nombre completo" ayuda="Tal como aparece en su cédula: la IA los compara.">
            {(p) => (
              <input
                {...p}
                required
                maxLength={200}
                value={f.nombre}
                onChange={(e) => cambiar("nombre", e.target.value)}
              />
            )}
          </Campo>
          <Campo etiqueta="Cédula o RUC">
            {(p) => (
              <input
                {...p}
                required
                inputMode="numeric"
                maxLength={13}
                value={f.identificacion}
                onChange={(e) => cambiar("identificacion", e.target.value.replace(/\D/g, ""))}
              />
            )}
          </Campo>
          <Campo etiqueta="Ingreso mensual neto (USD)" ayuda="Se contrasta con su rol de pagos verificado.">
            {(p) => (
              <input
                {...p}
                required
                inputMode="decimal"
                value={f.ingreso}
                onChange={(e) => cambiar("ingreso", e.target.value)}
                placeholder="1500.00"
              />
            )}
          </Campo>
          <Campo etiqueta="Fecha de ingreso deseada">
            {(p) => (
              <input
                {...p}
                type="date"
                required
                value={f.fechaIngreso}
                onChange={(e) => cambiar("fechaIngreso", e.target.value)}
              />
            )}
          </Campo>
          <Campo etiqueta="Ocupantes">
            {(p) => (
              <input
                {...p}
                type="number"
                min={1}
                max={20}
                required
                value={f.ocupantes}
                onChange={(e) => cambiar("ocupantes", e.target.value)}
              />
            )}
          </Campo>
          <label className="inline-flex items-center gap-2 self-end pb-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={f.mascotas}
              onChange={(e) => cambiar("mascotas", e.target.checked)}
            />
            Tengo mascotas
          </label>
        </div>
        <Campo etiqueta="Mensaje para el arrendador (opcional)">
          {(p) => (
            <textarea
              {...p}
              rows={2}
              maxLength={500}
              value={f.mensaje}
              onChange={(e) => cambiar("mensaje", e.target.value)}
            />
          )}
        </Campo>
        <AvisoError error={postular.error} />
        <div className="flex justify-end">
          <Boton
            type="submit"
            icono={<Send className="size-4" />}
            cargando={postular.isPending}
            disabled={!valido}
          >
            Enviar postulación
          </Boton>
        </div>
      </form>
    </Tarjeta>
  );
}
