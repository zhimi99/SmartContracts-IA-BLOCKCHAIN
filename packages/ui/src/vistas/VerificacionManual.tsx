import { ChevronRight, ShieldCheck, UserCheck } from "lucide-react";
import { Link } from "react-router";
import { AvisoError, Cargando, Insignia, Tarjeta, Vacio } from "../componentes/ui";
import { useGobernanza } from "../contexto";
import { useExpedientes, usePostulaciones } from "../datos/consultas";
import { formatearFechaHora } from "../formato";
import { useRutas } from "../rutas";

/**
 * Cola del administrador: documentos que la IA no confirmó (REVISION_HUMANA). Cada fila lleva al expediente, donde
 * el administrador ve el resultado de la IA y aprueba o rechaza con su firma (ADR 0015).
 */
export function VerificacionManual() {
  const { usuario } = useGobernanza();
  const rutas = useRutas();
  const expedientes = useExpedientes({});
  const postulaciones = usePostulaciones({ estado: "ENVIADA" }, { habilitada: usuario.rol === "ADMIN" });
  if (usuario.rol !== "ADMIN") {
    return <p className="text-sm text-slate-500">La verificación manual es tarea del administrador.</p>;
  }
  const pendientes = (expedientes.data?.pages.flatMap((p) => p.items) ?? []).filter(
    (e) => (e.documentos.porEstado.REVISION_HUMANA ?? 0) > 0,
  );
  const porExpediente = new Map(
    (postulaciones.data?.pages.flatMap((p) => p.items) ?? []).map((p) => [p.expedienteId, p]),
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Verificación manual</h1>
        <p className="mt-1 text-sm text-slate-500">
          Documentos que la IA no pudo confirmar. En el expediente, abra el archivo original, compárelo con el
          resultado de la IA y apruebe o rechace con su firma: la decisión queda en la bitácora y la
          atestación llega a la blockchain.
        </p>
      </div>
      <AvisoError error={expedientes.error ?? postulaciones.error} />
      {expedientes.isPending ? (
        <Cargando texto="Buscando documentos por verificar…" />
      ) : pendientes.length === 0 ? (
        <Vacio icono={<ShieldCheck className="size-8" />} titulo="No hay documentos por verificar">
          Cuando la IA no confirme un documento aparecerá aquí.
        </Vacio>
      ) : (
        <Tarjeta className="overflow-hidden">
          <ul className="-mx-5 -my-4 divide-y divide-slate-100">
            {pendientes.map((e) => {
              const postulacion = porExpediente.get(e.id);
              return (
                <li key={e.id}>
                  <Link
                    to={rutas.expediente(e.id)}
                    className="flex flex-wrap items-center gap-4 px-5 py-4 transition-colors hover:bg-slate-50"
                  >
                    <UserCheck className="size-5 text-amber-500" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-slate-900">
                        {postulacion
                          ? `${postulacion.nombrePostulante ?? "Postulante"} · ${postulacion.inmueble.titulo}`
                          : e.externalPropertyId}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        {postulacion ? "Postulación del catálogo" : "Expediente"} · actualizado{" "}
                        {formatearFechaHora(e.actualizadoEn)}
                      </p>
                    </div>
                    <Insignia tono="aviso">{e.documentos.porEstado.REVISION_HUMANA} por verificar</Insignia>
                    <ChevronRight className="size-4 text-slate-400" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        </Tarjeta>
      )}
    </div>
  );
}
