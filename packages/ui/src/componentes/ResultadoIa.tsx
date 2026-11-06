import type { Hallazgo, Validacion } from "@gobernanza/sdk";
import { BrainCircuit, CircleAlert, CircleX, Info, UserCheck } from "lucide-react";
import { porcentaje } from "../formato";
import { BarraScore, Dato, Insignia, type Tono } from "./ui";

const DECISION: Record<Validacion["decision"], { texto: string; tono: Tono }> = {
  APROBADO: { texto: "Aprobado automáticamente", tono: "exito" },
  REVISION_HUMANA: { texto: "Requiere revisión humana", tono: "aviso" },
  RECHAZADO: { texto: "Rechazado por el motor IA", tono: "peligro" },
};

const SEVERIDAD: Record<Hallazgo["severidad"], { icono: typeof Info; clase: string }> = {
  INFO: { icono: Info, clase: "text-sky-600" },
  ADVERTENCIA: { icono: CircleAlert, clase: "text-amber-600" },
  ERROR: { icono: CircleX, clase: "text-rose-600" },
};

/** Resultado del motor IDP: decisión, score, hallazgos (reglas, NER y forense) y campos extraídos. */
export function ResultadoIa({ validacion }: { readonly validacion: Validacion }) {
  const decision = DECISION[validacion.decision];
  const campos = Object.entries(validacion.camposExtraidos ?? {});
  return (
    <div className="space-y-4 rounded-lg border border-slate-200 bg-slate-50/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-medium text-slate-800">
          <BrainCircuit className="size-4 text-sky-600" aria-hidden />
          Validación con IA
        </div>
        <Insignia tono={decision.tono}>{decision.texto}</Insignia>
      </div>
      <BarraScore score={validacion.score} decision={validacion.decision} />
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Dato etiqueta="Modelo y política">
          <span className="font-mono text-xs">{validacion.modelVersion}</span>
        </Dato>
        <Dato etiqueta="Validación">
          <span className="font-mono text-xs">{validacion.id}</span>
        </Dato>
      </dl>

      <div>
        <h3 className="text-xs font-medium tracking-wide text-slate-500 uppercase">
          Hallazgos ({validacion.hallazgos.length})
        </h3>
        {validacion.hallazgos.length === 0 ? (
          <p className="mt-1 text-sm text-slate-500">Sin hallazgos: el documento cumple todas las reglas.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {validacion.hallazgos.map((h, i) => {
              const { icono: Icono, clase } = SEVERIDAD[h.severidad];
              return (
                <li
                  // Los hallazgos no tienen id; su orden lo fija el motor IA.
                  // biome-ignore lint/suspicious/noArrayIndexKey: lista inmutable
                  key={i}
                  className="flex items-start gap-2 rounded-md bg-white px-3 py-2 text-sm ring-1 ring-slate-200"
                >
                  <Icono className={`mt-0.5 size-4 shrink-0 ${clase}`} aria-label={h.severidad} />
                  <div className="min-w-0 flex-1">
                    <p className="text-slate-800">{h.mensaje}</p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Campo <span className="font-mono">{h.campo}</span>
                      {h.confianza !== undefined && <> · confianza {porcentaje(h.confianza)}</>}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {campos.length > 0 && (
        <div>
          <h3 className="text-xs font-medium tracking-wide text-slate-500 uppercase">Campos extraídos</h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Solo los ven el dueño del documento y el administrador; se guardan cifrados y nunca llegan a la
            cadena.
          </p>
          <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-2 rounded-md bg-white p-3 ring-1 ring-slate-200 sm:grid-cols-2">
            {campos.map(([campo, valor]) => (
              <div key={campo} className="flex justify-between gap-3 border-b border-slate-100 pb-1 text-sm">
                <dt className="font-mono text-xs text-slate-500">{campo}</dt>
                <dd className="text-right text-slate-900">{valor === null ? "—" : String(valor)}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {validacion.revisionHumana && (
        <div className="flex items-start gap-2 rounded-md bg-white px-3 py-2 text-sm ring-1 ring-slate-200">
          <UserCheck className="mt-0.5 size-4 text-indigo-600" aria-hidden />
          <div>
            <p className="font-medium text-slate-800">
              Revisión humana: {validacion.revisionHumana.decision === "APROBADO" ? "aprobado" : "rechazado"}{" "}
              por el administrador
            </p>
            {validacion.revisionHumana.motivo && (
              <p className="mt-0.5 text-slate-600">{validacion.revisionHumana.motivo}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
