import { Check, Copy, ExternalLink, LoaderCircle, TriangleAlert, X } from "lucide-react";
import { type ButtonHTMLAttributes, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useGobernanza } from "../contexto";
import { mensajeDeError } from "../datos/errores";
import { acortar } from "../formato";

export function cx(...clases: Array<string | false | null | undefined>): string {
  return clases.filter(Boolean).join(" ");
}

type Variante = "primario" | "secundario" | "peligro" | "fantasma" | "exito";

const VARIANTES: Record<Variante, string> = {
  primario: "bg-sky-600 text-white hover:bg-sky-700 focus-visible:outline-sky-600 shadow-sm",
  secundario: "bg-white text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 shadow-sm",
  peligro: "bg-rose-600 text-white hover:bg-rose-700 focus-visible:outline-rose-600 shadow-sm",
  exito: "bg-emerald-600 text-white hover:bg-emerald-700 focus-visible:outline-emerald-600 shadow-sm",
  fantasma: "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
};

export interface PropiedadesBoton extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variante?: Variante;
  readonly cargando?: boolean;
  readonly icono?: ReactNode;
  readonly tamano?: "sm" | "md";
}

export function Boton({
  variante = "primario",
  cargando = false,
  icono,
  tamano = "md",
  className,
  children,
  disabled,
  type = "button",
  ...resto
}: PropiedadesBoton) {
  return (
    <button
      type={type}
      disabled={disabled || cargando}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors",
        "focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50",
        tamano === "sm" ? "px-2.5 py-1.5 text-xs" : "px-3.5 py-2 text-sm",
        VARIANTES[variante],
        className,
      )}
      {...resto}
    >
      {cargando ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : icono}
      {children}
    </button>
  );
}

export function Tarjeta({
  titulo,
  descripcion,
  acciones,
  children,
  className,
  icono,
}: {
  readonly titulo?: ReactNode;
  readonly descripcion?: ReactNode;
  readonly acciones?: ReactNode;
  readonly children?: ReactNode;
  readonly className?: string;
  readonly icono?: ReactNode;
}) {
  return (
    <section className={cx("rounded-xl border border-slate-200 bg-white shadow-sm", className)}>
      {(titulo || acciones) && (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="flex min-w-0 items-start gap-3">
            {icono && <span className="mt-0.5 text-sky-600">{icono}</span>}
            <div className="min-w-0">
              {titulo && <h2 className="text-base font-semibold text-slate-900">{titulo}</h2>}
              {descripcion && <p className="mt-0.5 text-sm text-slate-500">{descripcion}</p>}
            </div>
          </div>
          {acciones && <div className="flex flex-wrap items-center gap-2">{acciones}</div>}
        </header>
      )}
      <div className="px-5 py-4">{children}</div>
    </section>
  );
}

export type Tono = "neutro" | "info" | "exito" | "aviso" | "peligro" | "marca";

const TONOS: Record<Tono, string> = {
  neutro: "bg-slate-100 text-slate-700 ring-slate-200",
  info: "bg-sky-50 text-sky-700 ring-sky-200",
  exito: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  aviso: "bg-amber-50 text-amber-800 ring-amber-200",
  peligro: "bg-rose-50 text-rose-700 ring-rose-200",
  marca: "bg-indigo-50 text-indigo-700 ring-indigo-200",
};

export function Insignia({
  tono = "neutro",
  children,
  icono,
  pulso = false,
}: {
  readonly tono?: Tono;
  readonly children: ReactNode;
  readonly icono?: ReactNode;
  readonly pulso?: boolean;
}) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset",
        TONOS[tono],
      )}
    >
      {pulso && <span className="size-1.5 animate-pulse rounded-full bg-current" aria-hidden />}
      {icono}
      {children}
    </span>
  );
}

export function Cargando({ texto = "Cargando…" }: { readonly texto?: string }) {
  return (
    <div className="flex items-center gap-2 py-6 text-sm text-slate-500" role="status">
      <LoaderCircle className="size-4 animate-spin" aria-hidden />
      {texto}
    </div>
  );
}

export function AvisoError({ error, className }: { readonly error: unknown; readonly className?: string }) {
  if (!error) return null;
  return (
    <div
      role="alert"
      className={cx(
        "flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800",
        className,
      )}
    >
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{mensajeDeError(error)}</span>
    </div>
  );
}

export function Vacio({
  icono,
  titulo,
  children,
}: {
  readonly icono?: ReactNode;
  readonly titulo: string;
  readonly children?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 px-6 py-10 text-center">
      {icono && <span className="text-slate-400">{icono}</span>}
      <p className="text-sm font-medium text-slate-700">{titulo}</p>
      {children && <div className="text-sm text-slate-500">{children}</div>}
    </div>
  );
}

/** Valor técnico (hash, dirección, id) abreviado, con botón para copiarlo completo. */
export function Hash({ valor, completo = false }: { readonly valor: string; readonly completo?: boolean }) {
  const [copiado, setCopiado] = useState(false);
  useEffect(() => {
    if (!copiado) return;
    const t = setTimeout(() => setCopiado(false), 1500);
    return () => clearTimeout(t);
  }, [copiado]);
  return (
    <span className="inline-flex max-w-full items-center gap-1 font-mono text-xs text-slate-700">
      <span className={completo ? "break-all" : "truncate"} title={valor}>
        {completo ? valor : acortar(valor, 10, 6)}
      </span>
      <button
        type="button"
        onClick={() => {
          void navigator.clipboard?.writeText(valor).then(() => setCopiado(true));
        }}
        className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
        aria-label="Copiar"
      >
        {copiado ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
      </button>
    </span>
  );
}

/** Enlace al explorador de bloques (Blockscout) de la red Besu; sin explorador, muestra solo el hash. */
export function EnlaceExplorador({
  tipo,
  valor,
  url,
}: {
  readonly tipo: "tx" | "address";
  readonly valor: string;
  readonly url?: string | undefined;
}) {
  const { exploradorUrl } = useGobernanza();
  const destino = url ?? (exploradorUrl ? `${exploradorUrl}/${tipo}/${valor}` : undefined);
  if (!destino) return <Hash valor={valor} />;
  return (
    <span className="inline-flex items-center gap-1">
      <Hash valor={valor} />
      <a
        href={destino}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-0.5 text-xs font-medium text-sky-700 hover:underline"
      >
        Blockscout <ExternalLink className="size-3" aria-hidden />
      </a>
    </span>
  );
}

export function Dato({ etiqueta, children }: { readonly etiqueta: ReactNode; readonly children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium tracking-wide text-slate-500 uppercase">{etiqueta}</dt>
      <dd className="mt-1 text-sm text-slate-900">{children}</dd>
    </div>
  );
}

const CLASE_CONTROL =
  "block w-full rounded-lg border-0 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm ring-1 ring-inset ring-slate-300 placeholder:text-slate-400 focus:ring-2 focus:ring-inset focus:ring-sky-600 disabled:bg-slate-50";

export function Campo({
  etiqueta,
  ayuda,
  children,
}: {
  readonly etiqueta: string;
  readonly ayuda?: ReactNode;
  readonly children: (props: { id: string; className: string }) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium text-slate-700">
        {etiqueta}
      </label>
      {children({ id, className: CLASE_CONTROL })}
      {ayuda && <p className="text-xs text-slate-500">{ayuda}</p>}
    </div>
  );
}

/** Diálogo modal nativo (`<dialog>`), accesible con teclado y Escape. */
export function Dialogo({
  abierto,
  alCerrar,
  titulo,
  descripcion,
  ancho = "normal",
  children,
}: {
  readonly abierto: boolean;
  readonly alCerrar: () => void;
  readonly titulo: string;
  readonly descripcion?: ReactNode;
  /** «amplio» para mostrar un documento junto a la decisión. */
  readonly ancho?: "normal" | "amplio";
  readonly children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialogo = ref.current;
    if (!dialogo) return;
    if (abierto && !dialogo.open) {
      if (typeof dialogo.showModal === "function") dialogo.showModal();
      else dialogo.setAttribute("open", "");
    } else if (!abierto && dialogo.open) {
      if (typeof dialogo.close === "function") dialogo.close();
      else dialogo.removeAttribute("open");
    }
  }, [abierto]);
  return (
    <dialog
      ref={ref}
      onClose={alCerrar}
      onCancel={alCerrar}
      aria-label={titulo}
      className={cx(
        "m-auto rounded-xl bg-white p-0 shadow-2xl backdrop:bg-slate-900/50",
        ancho === "amplio" ? "w-[min(64rem,calc(100vw-2rem))]" : "w-[min(32rem,calc(100vw-2rem))]",
      )}
    >
      {abierto && (
        <div>
          <header className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">{titulo}</h2>
              {descripcion && <p className="mt-1 text-sm text-slate-500">{descripcion}</p>}
            </div>
            <button
              type="button"
              onClick={alCerrar}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label="Cerrar"
            >
              <X className="size-4" />
            </button>
          </header>
          <div className="px-5 py-4">{children}</div>
        </div>
      )}
    </dialog>
  );
}

/** Barra de 0 a 1 con los umbrales de la política: rechazo, revisión humana y aprobación automática. */
export function BarraScore({ score, decision }: { readonly score: number; readonly decision: string }) {
  const color =
    decision === "APROBADO"
      ? "bg-emerald-500"
      : decision === "REVISION_HUMANA"
        ? "bg-amber-500"
        : "bg-rose-500";
  const ancho = `${Math.max(2, Math.min(100, Math.round(score * 100)))}%`;
  return (
    <div className="w-full">
      <div className="flex items-baseline justify-between">
        <span className="text-2xl font-semibold text-slate-900 tabular-nums">{score.toFixed(2)}</span>
        <span className="text-xs text-slate-500">score del motor IA (0 a 1)</span>
      </div>
      <meter className="sr-only" min={0} max={1} value={score} aria-label="Score del motor IA" />
      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100" aria-hidden>
        <div className={cx("h-full rounded-full", color)} style={{ width: ancho }} />
      </div>
    </div>
  );
}
