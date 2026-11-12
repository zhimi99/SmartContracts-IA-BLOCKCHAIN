import type { EstadoInmueble, EstadoPostulacion, PuntajeBemani, TipoInmueble } from "@gobernanza/sdk";
import { Building, Building2, CircleAlert, Hand, Home, Lightbulb, ShieldAlert, ThumbsUp } from "lucide-react";
import type { ReactNode } from "react";
import {
  COMPONENTES_PUNTAJE,
  ESTADOS_INMUEBLE,
  ESTADOS_POSTULACION,
  NIVELES_PUNTAJE,
  VERIFICACIONES,
} from "../formato";
import { cx, Insignia, type Tono } from "./ui";

/** Piezas visuales del catálogo y del puntaje BEMANI (ADR 0028). */

const TONO_INMUEBLE: Record<EstadoInmueble, Tono> = {
  PUBLICADO: "exito",
  PAUSADO: "neutro",
  RESERVADO: "marca",
};
const TONO_POSTULACION: Record<EstadoPostulacion, Tono> = {
  ENVIADA: "info",
  ACEPTADA: "exito",
  RECHAZADA: "neutro",
  RETIRADA: "neutro",
};
const TONO_NIVEL: Record<PuntajeBemani["nivel"], Tono> = { ALTO: "exito", MEDIO: "aviso", BAJO: "peligro" };
const TONO_VERIFICACION: Record<PuntajeBemani["verificacion"], Tono> = {
  OBSERVADA: "peligro",
  REQUIERE_REVISION: "aviso",
  PENDIENTE: "neutro",
  EN_CURSO: "info",
  COMPLETA: "exito",
};

export function EstadoInmuebleInsignia({ estado }: { readonly estado: EstadoInmueble }) {
  return <Insignia tono={TONO_INMUEBLE[estado]}>{ESTADOS_INMUEBLE[estado]}</Insignia>;
}

export function EstadoPostulacionInsignia({ estado }: { readonly estado: EstadoPostulacion }) {
  return <Insignia tono={TONO_POSTULACION[estado]}>{ESTADOS_POSTULACION[estado]}</Insignia>;
}

export function VerificacionInsignia({
  verificacion,
}: {
  readonly verificacion: PuntajeBemani["verificacion"];
}) {
  return (
    <Insignia tono={TONO_VERIFICACION[verificacion]} pulso={verificacion === "EN_CURSO"}>
      {VERIFICACIONES[verificacion]}
    </Insignia>
  );
}

const COLOR_NIVEL: Record<PuntajeBemani["nivel"], string> = {
  ALTO: "text-emerald-600",
  MEDIO: "text-amber-500",
  BAJO: "text-rose-600",
};

/** Indicador circular de 0 a 100 con el nivel. */
export function IndicadorPuntaje({
  puntaje,
  tamano = "md",
}: {
  readonly puntaje: PuntajeBemani;
  readonly tamano?: "sm" | "md";
}) {
  const radio = 42;
  const circunferencia = 2 * Math.PI * radio;
  const lado = tamano === "sm" ? "size-14" : "size-28";
  return (
    <div className="flex items-center gap-3">
      <div className={cx("relative shrink-0", lado)}>
        <svg viewBox="0 0 100 100" className="size-full -rotate-90" aria-hidden>
          <circle cx="50" cy="50" r={radio} fill="none" strokeWidth="10" className="stroke-slate-100" />
          <circle
            cx="50"
            cy="50"
            r={radio}
            fill="none"
            strokeWidth="10"
            strokeLinecap="round"
            stroke="currentColor"
            className={COLOR_NIVEL[puntaje.nivel]}
            strokeDasharray={circunferencia}
            strokeDashoffset={circunferencia * (1 - puntaje.total / 100)}
          />
        </svg>
        <span
          className={cx(
            "absolute inset-0 flex items-center justify-center font-semibold text-slate-900 tabular-nums",
            tamano === "sm" ? "text-base" : "text-3xl",
          )}
        >
          {puntaje.total}
        </span>
      </div>
      <meter className="sr-only" min={0} max={100} value={puntaje.total} aria-label="Puntaje BEMANI" />
      {tamano === "md" && (
        <div className="space-y-1">
          <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">Puntaje BEMANI</p>
          <Insignia tono={TONO_NIVEL[puntaje.nivel]}>{NIVELES_PUNTAJE[puntaje.nivel]}</Insignia>
          <div>
            <VerificacionInsignia verificacion={puntaje.verificacion} />
          </div>
        </div>
      )}
    </div>
  );
}

export function NivelInsignia({ nivel }: { readonly nivel: PuntajeBemani["nivel"] }) {
  return <Insignia tono={TONO_NIVEL[nivel]}>{NIVELES_PUNTAJE[nivel]}</Insignia>;
}

/** Barras de los cinco componentes con su explicación. */
export function DesglosePuntaje({ puntaje }: { readonly puntaje: PuntajeBemani }) {
  return (
    <ul className="space-y-3">
      {puntaje.componentes.map((c) => (
        <li key={c.clave}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="font-medium text-slate-800">{COMPONENTES_PUNTAJE[c.clave]}</span>
            <span className="text-slate-500 tabular-nums">
              {c.puntos} / {c.maximo}
            </span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
            <div
              className="h-full rounded-full bg-sky-500"
              style={{ width: `${Math.round((c.puntos / c.maximo) * 100)}%` }}
            />
          </div>
          <p className="mt-1 text-xs text-slate-500">{c.detalle}</p>
        </li>
      ))}
    </ul>
  );
}

const SUGERENCIA: Record<
  PuntajeBemani["sugerencias"][number]["tipo"],
  { icono: ReactNode; clase: string; etiqueta: string }
> = {
  RIESGO: {
    icono: <ShieldAlert className="size-4" />,
    clase: "text-rose-700 bg-rose-50",
    etiqueta: "Riesgo",
  },
  ACCION: {
    icono: <Lightbulb className="size-4" />,
    clase: "text-indigo-700 bg-indigo-50",
    etiqueta: "Sugerencia",
  },
  ADVERTENCIA: {
    icono: <CircleAlert className="size-4" />,
    clase: "text-amber-800 bg-amber-50",
    etiqueta: "Advertencia",
  },
  POSITIVA: {
    icono: <ThumbsUp className="size-4" />,
    clase: "text-emerald-700 bg-emerald-50",
    etiqueta: "A favor",
  },
};

export function Sugerencias({ puntaje }: { readonly puntaje: PuntajeBemani }) {
  if (puntaje.sugerencias.length === 0)
    return <p className="text-sm text-slate-500">Sin sugerencias por ahora.</p>;
  return (
    <ul className="space-y-2">
      {puntaje.sugerencias.map((s) => (
        <li
          key={s.mensaje}
          className={cx("flex items-start gap-2 rounded-lg px-3 py-2 text-sm", SUGERENCIA[s.tipo].clase)}
        >
          <span className="mt-0.5 shrink-0">{SUGERENCIA[s.tipo].icono}</span>
          <span>
            <span className="sr-only">{SUGERENCIA[s.tipo].etiqueta}: </span>
            {s.mensaje}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Aviso fijo junto al puntaje: es un apoyo y la decisión es humana (LOPDP, art. 20). */
export function AvisoDecisionHumana() {
  return (
    <p className="flex items-start gap-2 text-xs text-slate-500">
      <Hand className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      El puntaje BEMANI resume la verificación de la IA, la capacidad de pago y el historial en la plataforma.
      Es un apoyo: la decisión la toma el arrendador y no se acepta a nadie sin documentos verificados.
    </p>
  );
}

const FONDO_TIPO: Record<TipoInmueble, { clase: string; icono: ReactNode }> = {
  DEPARTAMENTO: { clase: "from-sky-500 to-indigo-600", icono: <Building2 className="size-10" /> },
  CASA: { clase: "from-emerald-500 to-teal-600", icono: <Home className="size-10" /> },
  SUITE: { clase: "from-violet-500 to-fuchsia-600", icono: <Building className="size-10" /> },
};

/** Portada ilustrada del inmueble: el catálogo no guarda fotos (sin datos de terceros ni archivos públicos). */
export function PortadaInmueble({
  tipo,
  className,
  children,
}: {
  readonly tipo: TipoInmueble;
  readonly className?: string;
  readonly children?: ReactNode;
}) {
  const { clase, icono } = FONDO_TIPO[tipo];
  return (
    <div
      className={cx(
        "relative flex items-center justify-center bg-gradient-to-br text-white/90",
        clase,
        className,
      )}
      aria-hidden
    >
      {icono}
      {children}
    </div>
  );
}
