import type { EventoAuditoria } from "@gobernanza/sdk";
import { Link2, Link2Off, Search } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useSearchParams } from "react-router";
import { AvisoError, Boton, Campo, Cargando, Hash, Insignia, Tarjeta, Vacio } from "../componentes/ui";
import { useGobernanza } from "../contexto";
import { useAuditoria } from "../datos/consultas";
import { formatearFechaHora } from "../formato";

/**
 * Bitácora encadenada por hash (`GET /v1/auditoria`). El administrador y el auditor la ven completa; el resto, sus
 * propias acciones. Se marca si cada evento enlaza con el anterior de la misma consulta.
 */
export function Auditoria() {
  const { usuario } = useGobernanza();
  const [parametros, setParametros] = useSearchParams();
  const entidad = parametros.get("entidad") ?? "";
  const [texto, setTexto] = useState(entidad);
  const consulta = useAuditoria(entidad);
  const eventos = consulta.data?.pages.flatMap((p) => p.items) ?? [];
  const completa = usuario.rol === "ADMIN" || usuario.rol === "AUDITOR";

  const filtrar = (e: FormEvent) => {
    e.preventDefault();
    setParametros(texto.trim() ? { entidad: texto.trim() } : {});
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Bitácora de auditoría</h1>
        <p className="mt-1 text-sm text-slate-500">
          {completa
            ? "Todos los eventos del módulo, encadenados por hash: alterar uno rompe la cadena."
            : "Sus propias acciones en el módulo, encadenadas por hash."}
        </p>
      </div>
      <Tarjeta>
        <form onSubmit={filtrar} className="flex flex-wrap items-end gap-3">
          <div className="min-w-64 flex-1">
            <Campo
              etiqueta="Entidad"
              ayuda="Un tipo (documento, contrato, expediente) o una entidad exacta (documento:<uuid>)."
            >
              {(p) => (
                <input
                  {...p}
                  value={texto}
                  onChange={(e) => setTexto(e.target.value)}
                  placeholder="documento"
                  className={`${p.className} font-mono`}
                />
              )}
            </Campo>
          </div>
          <Boton type="submit" variante="secundario" icono={<Search className="size-4" />}>
            Filtrar
          </Boton>
        </form>
      </Tarjeta>
      <AvisoError error={consulta.error} />
      {consulta.isPending ? (
        <Cargando texto="Cargando la bitácora…" />
      ) : eventos.length === 0 ? (
        <Vacio titulo="Sin eventos para esta consulta" />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-[48rem] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs tracking-wide text-slate-500 uppercase">
                <th className="px-4 py-2 font-medium">Cuándo</th>
                <th className="px-3 py-2 font-medium">Acción</th>
                <th className="px-3 py-2 font-medium">Entidad</th>
                <th className="px-3 py-2 font-medium">Actor</th>
                <th className="px-4 py-2 font-medium">Hash</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {eventos.map((evento, i) => (
                <FilaEvento
                  key={evento.id}
                  evento={evento}
                  anterior={i > 0 ? eventos[i - 1] : undefined}
                  filtrada={!!entidad || !completa}
                />
              ))}
            </tbody>
          </table>
        </div>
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
    </div>
  );
}

function FilaEvento({
  evento,
  anterior,
  filtrada,
}: {
  readonly evento: EventoAuditoria;
  readonly anterior: EventoAuditoria | undefined;
  readonly filtrada: boolean;
}) {
  // Solo en la bitácora completa y sin filtros cada evento sigue al anterior de la página.
  const enlaza = anterior ? evento.prevHash === anterior.hash : undefined;
  return (
    <tr className="align-top">
      <td className="px-4 py-2 whitespace-nowrap text-slate-600">{formatearFechaHora(evento.ocurridoEn)}</td>
      <td className="px-3 py-2">
        <Insignia tono="info">{evento.accion}</Insignia>
      </td>
      <td className="px-3 py-2">
        <span className="font-mono text-xs text-slate-700">{evento.entidad}</span>
      </td>
      <td className="px-3 py-2">
        <span className="font-mono text-xs text-slate-600">{evento.actor}</span>
      </td>
      <td className="px-4 py-2">
        <div className="flex items-center gap-1.5">
          {!filtrada &&
            enlaza !== undefined &&
            (enlaza ? (
              <Link2 className="size-3.5 text-emerald-600" aria-label="Enlaza con el evento anterior" />
            ) : (
              <Link2Off className="size-3.5 text-rose-600" aria-label="No enlaza con el evento anterior" />
            ))}
          <Hash valor={evento.hash} />
        </div>
      </td>
    </tr>
  );
}
