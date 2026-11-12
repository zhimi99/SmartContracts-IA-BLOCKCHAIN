import {
  Blocks,
  BrainCircuit,
  CircleCheck,
  CircleX,
  ExternalLink,
  Link2,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { configuracion } from "../configuracion";
import { type Sesion, useSesion } from "../sesion/sesion";
import {
  EVIDENCIA,
  type EventoCadena,
  type GrupoEvidencia,
  type ResultadoCadena,
  verificarCadena,
} from "./evidencia/datos";

const ICONOS: Record<GrupoEvidencia["id"], typeof BrainCircuit> = {
  oe2: BrainCircuit,
  oe3: Blocks,
  oe4: ShieldCheck,
};

/** Páginas de 100 eventos; con 20 se cubre una demostración larga sin cargar de más la API. */
const PAGINAS_MAXIMAS = 20;

type EstadoCadena =
  | { readonly fase: "comprobando" }
  | { readonly fase: "lista"; readonly resultado: ResultadoCadena; readonly truncada: boolean }
  | { readonly fase: "error"; readonly mensaje: string };

async function leerBitacora(sesion: Sesion): Promise<{ eventos: EventoCadena[]; truncada: boolean }> {
  const eventos: EventoCadena[] = [];
  let cursor: string | null = null;
  for (let pagina = 0; pagina < PAGINAS_MAXIMAS; pagina++) {
    const url = new URL(`${configuracion.apiUrl}/v1/auditoria`, globalThis.location.href);
    url.searchParams.set("limit", "100");
    if (cursor) url.searchParams.set("cursor", cursor);
    const peticion = new Request(url, {
      headers: { authorization: `Bearer ${await sesion.obtenerToken()}` },
    });
    const respuesta = await (sesion.fetch ?? fetch)(peticion);
    if (!respuesta.ok) throw new Error(`La API respondió ${respuesta.status} al leer la bitácora`);
    const cuerpo = (await respuesta.json()) as { items: EventoCadena[]; nextCursor?: string | null };
    eventos.push(...cuerpo.items);
    cursor = cuerpo.nextCursor ?? null;
    if (!cursor) return { eventos, truncada: false };
  }
  return { eventos, truncada: true };
}

/** Evidencia de la tesis: resultados medidos por objetivo y la comprobación en vivo de la bitácora encadenada. */
export function Evidencia() {
  const { sesion, modo } = useSesion();
  const [cadena, setCadena] = useState<EstadoCadena>({ fase: "comprobando" });
  const completa = sesion?.usuario.rol === "ADMIN" || sesion?.usuario.rol === "AUDITOR";

  const comprobar = useCallback(async () => {
    if (!sesion) return;
    setCadena({ fase: "comprobando" });
    try {
      const { eventos, truncada } = await leerBitacora(sesion);
      setCadena({ fase: "lista", resultado: verificarCadena(eventos), truncada });
    } catch (error) {
      setCadena({ fase: "error", mensaje: error instanceof Error ? error.message : String(error) });
    }
  }, [sesion]);
  useEffect(() => {
    void comprobar();
  }, [comprobar]);

  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <p className="text-xs font-semibold tracking-widest text-sky-700 uppercase">Evidencia de la tesis</p>
        <h1 className="text-2xl font-semibold text-slate-900">Resultados medidos por objetivo específico</h1>
        <p className="max-w-3xl text-sm text-slate-600">
          Cada cifra sale de una corrida documentada en el repositorio, con la versión en que se midió y su
          fuente. Abajo, la consola comprueba en vivo que la bitácora de auditoría no fue alterada.
        </p>
      </header>

      <section
        aria-labelledby="titulo-cadena"
        className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-600">
              <Link2 className="size-5" />
            </span>
            <div>
              <h2 id="titulo-cadena" className="text-base font-semibold text-slate-900">
                Integridad de la bitácora, en vivo
              </h2>
              <p className="mt-1 max-w-2xl text-sm text-slate-600">
                Cada evento guarda el hash SHA-256 del anterior (ADR 0017). Si alguien borra, inserta o
                reordena un evento, la cadena se rompe en ese punto.{" "}
                {modo === "simulado"
                  ? "Ahora se comprueba la bitácora del simulador."
                  : "Ahora se comprueba la bitácora de la API real."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void comprobar()}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-sky-700 hover:underline"
          >
            <RefreshCw className="size-4" /> Comprobar de nuevo
          </button>
        </div>
        <div className="mt-4 rounded-lg bg-slate-50 px-4 py-3 text-sm" aria-live="polite">
          {cadena.fase === "comprobando" && (
            <p className="flex items-center gap-2 text-slate-500">
              <LoaderCircle className="size-4 animate-spin" /> Leyendo la bitácora…
            </p>
          )}
          {cadena.fase === "error" && (
            <p className="flex items-center gap-2 text-rose-700">
              <CircleX className="size-4" /> {cadena.mensaje}
            </p>
          )}
          {cadena.fase === "lista" && <ResultadoBitacora estado={cadena} completa={completa} />}
        </div>
      </section>

      {EVIDENCIA.map((grupo) => (
        <GrupoResultados key={grupo.id} grupo={grupo} />
      ))}
    </div>
  );
}

function ResultadoBitacora({
  estado,
  completa,
}: {
  readonly estado: Extract<EstadoCadena, { fase: "lista" }>;
  readonly completa: boolean;
}) {
  const { resultado, truncada } = estado;
  if (!completa) {
    return (
      <p className="flex items-start gap-2 text-amber-800">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" />
        Con este rol la API solo entrega sus propias acciones ({resultado.eventos} eventos), así que la cadena
        completa no se puede comprobar. Cambie al rol Administrador o Auditor.
      </p>
    );
  }
  if (resultado.eventos === 0) {
    return <p className="text-slate-600">La bitácora está vacía: recorra el flujo y vuelva a comprobar.</p>;
  }
  if (resultado.rotura !== null) {
    return (
      <p className="flex items-start gap-2 font-medium text-rose-700">
        <CircleX className="mt-0.5 size-4 shrink-0" />
        Cadena rota en el evento {resultado.rotura + 1} de {resultado.eventos}: su hash anterior no coincide
        con el evento previo.
      </p>
    );
  }
  return (
    <p className="flex items-start gap-2 font-medium text-emerald-800">
      <CircleCheck className="mt-0.5 size-4 shrink-0" />
      {resultado.eventos} eventos encadenados sin roturas
      {resultado.desdeElOrigen ? ", desde el primer evento de la bitácora" : ""}
      {truncada ? ` (se revisaron los primeros ${PAGINAS_MAXIMAS * 100})` : ""}.
    </p>
  );
}

function GrupoResultados({ grupo }: { readonly grupo: GrupoEvidencia }) {
  const Icono = ICONOS[grupo.id];
  return (
    <section aria-labelledby={`titulo-${grupo.id}`} className="space-y-4">
      <div className="flex gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
          <Icono className="size-5" />
        </span>
        <div>
          <h2 id={`titulo-${grupo.id}`} className="text-base font-semibold text-slate-900">
            <span className="text-sky-700">{grupo.objetivo}</span> · {grupo.titulo}
          </h2>
          <p className="mt-1 max-w-3xl text-sm text-slate-600">{grupo.resumen}</p>
        </div>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {grupo.indicadores.map((i) => (
          <li
            key={i.etiqueta}
            className={`rounded-xl border bg-white p-4 shadow-sm ${i.tono === "limite" ? "border-amber-300" : "border-slate-200"}`}
          >
            <p
              className={`text-2xl font-semibold tabular-nums ${i.tono === "limite" ? "text-amber-700" : "text-slate-900"}`}
            >
              {i.valor}
            </p>
            <p className="mt-1 text-sm font-medium text-slate-800">{i.etiqueta}</p>
            <p className="mt-1 text-xs text-slate-500">{i.detalle}</p>
            {i.tono === "limite" && (
              <p className="mt-2 text-[11px] font-semibold tracking-wide text-amber-700 uppercase">
                Limitación reconocida
              </p>
            )}
          </li>
        ))}
      </ul>
      {grupo.nota && <p className="max-w-3xl text-xs text-slate-500">{grupo.nota}</p>}
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {grupo.fuentes.map((f) => (
          <a
            key={f.url}
            href={f.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-medium text-sky-700 hover:underline"
          >
            {f.texto} <ExternalLink className="size-3" />
          </a>
        ))}
      </p>
    </section>
  );
}
