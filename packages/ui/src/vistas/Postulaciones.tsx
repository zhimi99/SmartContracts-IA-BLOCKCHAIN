import type { EstadoPostulacion } from "@gobernanza/sdk";
import { ClipboardList } from "lucide-react";
import { useState } from "react";
import { AvisoDecisionHumana } from "../componentes/Puntaje";
import { AvisoError, Boton, Campo, Cargando, Tarjeta, Vacio } from "../componentes/ui";
import { useGobernanza } from "../contexto";
import { usePostulaciones } from "../datos/consultas";
import { ESTADOS_POSTULACION } from "../formato";
import { FilaPostulante } from "./DetalleInmueble";

const ESTADOS = Object.keys(ESTADOS_POSTULACION) as EstadoPostulacion[];

/**
 * Postulaciones visibles para el usuario (GET /v1/postulaciones): el arrendatario ve las suyas; el arrendador,
 * los postulantes de todos sus inmuebles; el administrador y el auditor, todas.
 */
export function Postulaciones() {
  const { usuario } = useGobernanza();
  const [estado, setEstado] = useState<EstadoPostulacion | "">("");
  const consulta = usePostulaciones(estado ? { estado } : {});
  const items = consulta.data?.pages.flatMap((p) => p.items) ?? [];
  const esArrendatario = usuario.rol === "ARRENDATARIO";
  const titulo = esArrendatario
    ? "Mis postulaciones"
    : usuario.rol === "ARRENDADOR"
      ? "Postulantes a mis inmuebles"
      : "Postulaciones";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">{titulo}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {esArrendatario
              ? "Siga el estado de cada postulación y su puntaje BEMANI; suba los documentos desde su expediente."
              : "Cada postulación muestra el puntaje BEMANI y el estado de la verificación documental."}
          </p>
        </div>
        <div className="w-52">
          <Campo etiqueta="Estado">
            {(p) => (
              <select
                {...p}
                value={estado}
                onChange={(e) => setEstado(e.target.value as EstadoPostulacion | "")}
              >
                <option value="">Todas</option>
                {ESTADOS.map((e) => (
                  <option key={e} value={e}>
                    {ESTADOS_POSTULACION[e]}
                  </option>
                ))}
              </select>
            )}
          </Campo>
        </div>
      </div>
      <AvisoError error={consulta.error} />
      {consulta.isPending ? (
        <Cargando texto="Cargando postulaciones…" />
      ) : items.length === 0 ? (
        <Vacio icono={<ClipboardList className="size-8" />} titulo="No hay postulaciones que mostrar">
          {esArrendatario ? "Explore el catálogo y postule a un inmueble." : "Aún nadie ha postulado."}
        </Vacio>
      ) : (
        <Tarjeta className="overflow-hidden">
          <ul className="-mx-5 -my-4 divide-y divide-slate-100">
            {items.map((p) => (
              <FilaPostulante key={p.id} postulacion={p} conInmueble />
            ))}
          </ul>
        </Tarjeta>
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
      {!esArrendatario && <AvisoDecisionHumana />}
    </div>
  );
}
