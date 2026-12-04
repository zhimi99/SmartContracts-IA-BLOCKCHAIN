import type { EstadoContrato } from "@gobernanza/sdk";
import { Check } from "lucide-react";
import { ESTADOS_CONTRATO } from "../formato";
import { cx } from "./ui";

const PASOS: readonly EstadoContrato[] = ["BORRADOR", "VALIDADO", "FIRMADO", "ACTIVO", "TERMINADO"];

const DESCRIPCION: Record<EstadoContrato, string> = {
  BORRADOR: "Fuera de la cadena",
  VALIDADO: "Registrado en el LeaseManager",
  FIRMADO: "Ambas partes firmaron (EIP-712)",
  ACTIVO: "Depósito en custodia",
  EN_MORA: "Venció el plazo de gracia",
  TERMINADO: "Depósito liquidado",
};

/** Sin el módulo de pagos (ADR 0030) la cadena solo registra el ciclo de vida: no hay depósito en custodia. */
const DESCRIPCION_REGISTRO: Partial<Record<EstadoContrato, string>> = {
  ACTIVO: "En vigencia, token emitido",
  TERMINADO: "Terminación registrada",
};

/** Máquina de estados del LeaseManager (ADR 0011): EN_MORA se muestra sobre el paso Activo. */
export function LineaContrato({
  estado,
  pagosHabilitados = false,
}: {
  readonly estado: EstadoContrato;
  readonly pagosHabilitados?: boolean;
}) {
  const descripcion = (paso: EstadoContrato) =>
    (!pagosHabilitados && DESCRIPCION_REGISTRO[paso]) || DESCRIPCION[paso];
  const actual = PASOS.indexOf(estado === "EN_MORA" ? "ACTIVO" : estado);
  return (
    <ol className="grid grid-cols-2 gap-3 sm:grid-cols-5" aria-label="Estado del contrato">
      {PASOS.map((paso, i) => {
        const hecho = i < actual || (estado === "TERMINADO" && i === actual);
        const enCurso = i === actual && estado !== "TERMINADO";
        const mora = enCurso && estado === "EN_MORA";
        return (
          <li key={paso} className="flex items-start gap-2" aria-current={enCurso ? "step" : undefined}>
            <span
              className={cx(
                "flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                hecho && "bg-emerald-600 text-white",
                enCurso && !mora && "bg-sky-600 text-white ring-4 ring-sky-100",
                mora && "bg-rose-600 text-white ring-4 ring-rose-100",
                !hecho && !enCurso && "bg-slate-100 text-slate-500",
              )}
            >
              {hecho ? <Check className="size-4" /> : i + 1}
            </span>
            <div className="min-w-0">
              <p
                className={cx("text-sm font-medium", enCurso || hecho ? "text-slate-900" : "text-slate-500")}
              >
                {mora ? ESTADOS_CONTRATO.EN_MORA : ESTADOS_CONTRATO[paso]}
              </p>
              <p className="text-xs text-slate-500">{mora ? DESCRIPCION.EN_MORA : descripcion(paso)}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
