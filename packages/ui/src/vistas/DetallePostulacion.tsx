import type { Postulacion } from "@gobernanza/sdk";
import { ArrowLeft, Check, FileText, FolderOpen, Gauge, Lightbulb, Undo2, UserRound, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { EstadoDocumentoInsignia } from "../componentes/estados";
import {
  AvisoDecisionHumana,
  DesglosePuntaje,
  EstadoPostulacionInsignia,
  IndicadorPuntaje,
  Sugerencias,
} from "../componentes/Puntaje";
import { AvisoError, Boton, Campo, Cargando, Dato, Dialogo, Insignia, Tarjeta } from "../componentes/ui";
import { BotonVerDocumento } from "../componentes/VisorDocumento";
import { useGobernanza } from "../contexto";
import {
  useDecidirPostulacion,
  useInmueble,
  usePostulacion,
  useRetirarPostulacion,
} from "../datos/consultas";
import { formatearDinero, formatearFecha, formatearFechaHora, porcentaje, TIPOS_DOCUMENTO } from "../formato";
import { useRutas } from "../rutas";

/**
 * Postulación con el desglose del puntaje BEMANI y las sugerencias. El arrendador acepta o rechaza; el postulante
 * sube sus documentos en su expediente o retira la postulación; el administrador verifica a mano lo que la IA no
 * confirmó.
 */
export function DetallePostulacion() {
  const { postulacionId = "" } = useParams();
  const { usuario } = useGobernanza();
  const rutas = useRutas();
  const navegar = useNavigate();
  const consulta = usePostulacion(postulacionId);
  const inmueble = useInmueble(consulta.data?.inmuebleId ?? "");
  if (consulta.isPending) return <Cargando texto="Cargando postulación…" />;
  if (consulta.error) return <AvisoError error={consulta.error} />;
  const p = consulta.data;
  const esPostulante = usuario.id === p.postulanteId;
  const decide = (inmueble.data?.propio ?? false) || usuario.rol === "ADMIN";
  const veExpediente =
    esPostulante || usuario.rol === "ADMIN" || usuario.rol === "AUDITOR" || p.estado === "ACEPTADA";
  // El dueño del inmueble ve los archivos mientras la postulación siga viva (ADR 0029); el auditor, nunca.
  const veArchivos =
    esPostulante ||
    usuario.rol === "ADMIN" ||
    ((inmueble.data?.propio ?? false) && (p.estado === "ENVIADA" || p.estado === "ACEPTADA"));

  return (
    <div className="space-y-6">
      <Link
        to={rutas.inmueble(p.inmuebleId)}
        className="inline-flex items-center gap-1 text-sm text-sky-700 hover:underline"
      >
        <ArrowLeft className="size-4" /> {p.inmueble.titulo}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold text-slate-900">
              {esPostulante ? "Mi postulación" : (p.nombrePostulante ?? "Postulación")}
            </h1>
            <EstadoPostulacionInsignia estado={p.estado} />
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {p.inmueble.titulo} · {p.inmueble.sector} · {formatearDinero(p.inmueble.canonMensual)} al mes
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {veExpediente && (
            <Boton
              variante={esPostulante && p.estado === "ENVIADA" ? "primario" : "secundario"}
              icono={<FolderOpen className="size-4" />}
              onClick={() => navegar(rutas.expediente(p.expedienteId))}
            >
              {esPostulante && p.estado === "ENVIADA" ? "Subir mis documentos" : "Abrir expediente"}
            </Boton>
          )}
          {esPostulante && p.estado === "ENVIADA" && <Retirar postulacion={p} />}
        </div>
      </div>

      {p.motivoDecision && (
        <p className="rounded-lg bg-slate-100 px-4 py-3 text-sm text-slate-700">Motivo: {p.motivoDecision}</p>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Tarjeta titulo="Puntaje BEMANI" icono={<Gauge className="size-5" />} className="lg:col-span-1">
          <div className="space-y-5">
            <IndicadorPuntaje puntaje={p.puntaje} />
            <DesglosePuntaje puntaje={p.puntaje} />
            <p className="text-xs text-slate-400">Modelo {p.puntaje.version}</p>
          </div>
        </Tarjeta>
        <div className="space-y-6 lg:col-span-2">
          <Tarjeta titulo="Sugerencias para decidir" icono={<Lightbulb className="size-5" />}>
            <Sugerencias puntaje={p.puntaje} />
            <div className="mt-4">
              <AvisoDecisionHumana />
            </div>
            {decide && p.estado === "ENVIADA" && <Decidir postulacion={p} />}
          </Tarjeta>
          <Tarjeta
            titulo="Documentos del postulante"
            descripcion={
              veArchivos && !esPostulante
                ? "Ábralos y compárelos con los datos declarados. Los valida la IA; si no los confirma, un administrador los verifica manualmente."
                : "Los valida la IA; si no los confirma, un administrador los verifica manualmente."
            }
            icono={<FileText className="size-5" />}
          >
            {p.documentos.length === 0 ? (
              <p className="text-sm text-slate-500">
                {esPostulante
                  ? "Todavía no sube documentos: abra su expediente y suba su cédula y su rol de pagos."
                  : "El postulante todavía no sube documentos."}
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {p.documentos.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span className="font-medium text-slate-800">{TIPOS_DOCUMENTO[d.tipo]}</span>
                    <span className="flex flex-wrap items-center gap-2">
                      {d.scoreIa !== undefined && (
                        <span className="text-xs text-slate-500">IA {porcentaje(d.scoreIa)}</span>
                      )}
                      {d.revisadoPorHumano && (
                        <Insignia tono="marca">Verificado por un administrador</Insignia>
                      )}
                      <EstadoDocumentoInsignia estado={d.estado} />
                      {veArchivos && <BotonVerDocumento documentoId={d.id} tipo={d.tipo} />}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Tarjeta>
          <Tarjeta titulo="Datos de la postulación" icono={<UserRound className="size-5" />}>
            <dl className="grid gap-4 sm:grid-cols-3">
              <Dato etiqueta="Ocupantes">{p.ocupantes}</Dato>
              <Dato etiqueta="Mascotas">{p.mascotas ? "Sí" : "No"}</Dato>
              <Dato etiqueta="Fecha de ingreso">{formatearFecha(p.fechaIngreso)}</Dato>
              {p.ingresoMensual && (
                <Dato etiqueta="Ingreso mensual">{formatearDinero(p.ingresoMensual)}</Dato>
              )}
              {p.puntaje.relacionCanonIngreso !== null && (
                <Dato etiqueta="Canon / ingreso">{porcentaje(p.puntaje.relacionCanonIngreso)}</Dato>
              )}
              <Dato etiqueta="Postuló">{formatearFechaHora(p.creadaEn)}</Dato>
            </dl>
            {p.mensaje && (
              <p className="mt-4 rounded-lg bg-slate-50 px-4 py-3 text-sm text-slate-700">“{p.mensaje}”</p>
            )}
          </Tarjeta>
        </div>
      </div>
    </div>
  );
}

function Decidir({ postulacion: p }: { readonly postulacion: Postulacion }) {
  const decidir = useDecidirPostulacion(p.id);
  const [rechazando, setRechazando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const verificada = p.puntaje.verificacion === "COMPLETA";
  const rechazar = (e: FormEvent) => {
    e.preventDefault();
    decidir.mutate(
      { decision: "RECHAZADA", ...(motivo.trim() ? { motivo: motivo.trim() } : {}) },
      { onSuccess: () => setRechazando(false) },
    );
  };
  return (
    <div className="mt-5 space-y-3 border-t border-slate-100 pt-4">
      <div className="flex flex-wrap gap-2">
        <Boton
          variante="exito"
          icono={<Check className="size-4" />}
          disabled={!verificada}
          cargando={decidir.isPending && decidir.variables?.decision === "ACEPTADA"}
          onClick={() => decidir.mutate({ decision: "ACEPTADA" })}
        >
          Aceptar postulante
        </Boton>
        <Boton variante="secundario" icono={<X className="size-4" />} onClick={() => setRechazando(true)}>
          Rechazar
        </Boton>
      </div>
      {!verificada && (
        <p className="text-xs text-slate-500">
          Se acepta cuando sus documentos obligatorios están verificados por la IA o por un administrador.
        </p>
      )}
      <AvisoError error={decidir.error} />
      <Dialogo
        abierto={rechazando}
        alCerrar={() => setRechazando(false)}
        titulo="Rechazar postulación"
        descripcion="El postulante verá el motivo. No escriba datos personales."
      >
        <form onSubmit={rechazar} className="space-y-4">
          <Campo etiqueta="Motivo (opcional)">
            {(props) => (
              <textarea
                {...props}
                rows={3}
                maxLength={500}
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
              />
            )}
          </Campo>
          <div className="flex justify-end gap-2">
            <Boton variante="secundario" onClick={() => setRechazando(false)}>
              Cancelar
            </Boton>
            <Boton type="submit" variante="peligro" cargando={decidir.isPending}>
              Rechazar
            </Boton>
          </div>
        </form>
      </Dialogo>
    </div>
  );
}

function Retirar({ postulacion: p }: { readonly postulacion: Postulacion }) {
  const retirar = useRetirarPostulacion(p.id);
  return (
    <>
      <Boton
        variante="fantasma"
        icono={<Undo2 className="size-4" />}
        cargando={retirar.isPending}
        onClick={() => retirar.mutate(undefined)}
      >
        Retirar postulación
      </Boton>
      <AvisoError error={retirar.error} />
    </>
  );
}
