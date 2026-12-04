import { ROLES_GOBERNANZA } from "@gobernanza/ui";
import {
  Activity,
  ArrowRight,
  BadgeCheck,
  Blocks,
  BrainCircuit,
  CircleCheck,
  CircleX,
  Database,
  ExternalLink,
  KeyRound,
  LoaderCircle,
  RefreshCw,
  Server,
  ShieldCheck,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { configuracion } from "../configuracion";
import { useSesion } from "../sesion/sesion";

interface Servicio {
  readonly nombre: string;
  readonly descripcion: string;
  readonly icono: typeof Server;
  readonly url?: string;
  readonly cabeceras?: Record<string, string>;
}

const SERVICIOS: readonly Servicio[] = [
  {
    nombre: "API del módulo",
    descripcion: "NestJS · REST /v1, outbox y webhooks",
    icono: Server,
    url: `${configuracion.apiUrl}/salud`,
  },
  {
    nombre: "Motor IDP",
    descripcion: "FastAPI · OCR, VLM, NER y forense (OE2)",
    icono: BrainCircuit,
    url: "/idp/salud",
  },
  {
    nombre: "Oráculo",
    descripcion: "viem + BullMQ · EIP-712 y EAS (OE4)",
    icono: BadgeCheck,
    url: "/oraculo/salud",
  },
  {
    nombre: "Supabase Auth",
    descripcion: "JWT con gobernanza_role (ADR 0004)",
    icono: KeyRound,
    url: `${configuracion.supabaseUrl}/auth/v1/health`,
    cabeceras: { apikey: configuracion.supabaseAnonKey },
  },
];

type Salud = "comprobando" | "bien" | "mal";

/** Estado de los servicios del ecosistema y guía del recorrido de la demostración por rol. */
export function Ecosistema() {
  const { sesion, modo } = useSesion();
  const [salud, setSalud] = useState<Record<string, Salud>>({});
  const comprobar = useCallback(async () => {
    setSalud(Object.fromEntries(SERVICIOS.map((s) => [s.nombre, "comprobando" as Salud])));
    await Promise.all(
      SERVICIOS.map(async (s) => {
        let estado: Salud = "mal";
        if (modo === "simulado") estado = "bien";
        else if (s.url) {
          try {
            const r = await fetch(s.url, { headers: s.cabeceras ?? {} });
            estado = r.ok ? "bien" : "mal";
          } catch {
            estado = "mal";
          }
        }
        setSalud((anterior) => ({ ...anterior, [s.nombre]: estado }));
      }),
    );
  }, [modo]);
  useEffect(() => {
    void comprobar();
  }, [comprobar]);

  return (
    <div className="space-y-8">
      <section className="relative overflow-hidden rounded-2xl bg-slate-950 px-6 py-8 text-white sm:px-10">
        <div className="pointer-events-none absolute -top-24 -right-24 size-96 rounded-full bg-sky-500/25 blur-3xl" />
        <p className="relative text-xs font-semibold tracking-widest text-sky-300 uppercase">
          Ecosistema de la tesis
        </p>
        <h1 className="relative mt-2 max-w-3xl text-2xl font-semibold sm:text-3xl">
          Validación documental con IA y contratación inteligente de arrendamientos
        </h1>
        <p className="relative mt-3 max-w-2xl text-sm text-slate-300">
          Hola, {sesion?.usuario.correo}. Está como{" "}
          <strong>{sesion?.usuario.rol ? ROLES_GOBERNANZA[sesion.usuario.rol] : "sin rol"}</strong>
          {modo === "simulado" ? " en el modo simulado." : " contra la pila local."} Cambie de rol en la barra
          lateral para recorrer el flujo completo.
        </p>
        <div className="relative mt-6 flex flex-wrap gap-3">
          <Link
            to="/gobernanza"
            className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-sm font-medium text-white hover:bg-sky-400"
          >
            Ir a los expedientes <ArrowRight className="size-4" />
          </Link>
          {modo !== "simulado" && (
            <>
              <a
                href={configuracion.exploradorUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 rounded-lg bg-white/10 px-4 py-2 text-sm font-medium text-white ring-1 ring-white/20 hover:bg-white/15"
              >
                Blockscout <ExternalLink className="size-4" />
              </a>
              <a
                href={configuracion.supabaseStudioUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 rounded-lg bg-white/10 px-4 py-2 text-sm font-medium text-white ring-1 ring-white/20 hover:bg-white/15"
              >
                Supabase Studio <ExternalLink className="size-4" />
              </a>
            </>
          )}
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <Activity className="size-5 text-sky-600" /> Estado de los servicios
          </h2>
          <button
            type="button"
            onClick={() => void comprobar()}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-sky-700 hover:underline"
          >
            <RefreshCw className="size-4" /> Comprobar
          </button>
        </div>
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {SERVICIOS.map((s) => {
            const estado = salud[s.nombre] ?? "comprobando";
            return (
              <li key={s.nombre} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <s.icono className="size-5 text-slate-500" />
                  {estado === "comprobando" ? (
                    <LoaderCircle className="size-4 animate-spin text-slate-400" aria-label="Comprobando" />
                  ) : estado === "bien" ? (
                    <CircleCheck className="size-5 text-emerald-600" aria-label="En línea" />
                  ) : (
                    <CircleX className="size-5 text-rose-600" aria-label="Sin respuesta" />
                  )}
                </div>
                <p className="mt-3 text-sm font-medium text-slate-900">{s.nombre}</p>
                <p className="text-xs text-slate-500">{s.descripcion}</p>
                <p
                  className={`mt-2 text-xs font-medium ${estado === "bien" ? "text-emerald-700" : estado === "mal" ? "text-rose-700" : "text-slate-400"}`}
                >
                  {estado === "bien"
                    ? modo === "simulado"
                      ? "Simulado"
                      : "En línea"
                    : estado === "mal"
                      ? "Sin respuesta"
                      : "Comprobando…"}
                </p>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">Recorrido de la demostración</h2>
          <ol className="mt-4 space-y-4">
            {[
              [
                "ARRENDADOR",
                "Crea el expediente del inmueble, invita al arrendatario y sube su cédula y el certificado de propiedad.",
              ],
              [
                "ARRENDATARIO",
                "Sube su cédula y su rol de pagos. El motor IA decide: aprueba, rechaza o pide revisión humana.",
              ],
              [
                "ADMIN",
                "Resuelve los casos dudosos con su firma EIP-712. El oráculo atesta cada documento en EAS.",
              ],
              [
                "ARRENDADOR",
                "Con el expediente aprobado, genera el contrato: el oráculo lo registra en el LeaseManager.",
              ],
              [
                "ARRENDATARIO",
                "Ambas partes firman con EIP-712 y el administrador confirma la entrada en vigencia: la cadena registra el contrato aceptado.",
              ],
              [
                "ADMIN",
                "Al terminar, la cadena registra la terminación y su motivo. Los pagos quedan fuera del módulo (ADR 0030).",
              ],
              [
                "AUDITOR",
                "Revisa la bitácora encadenada por hash y verifica documentos por su huella pública.",
              ],
            ].map(([rol, texto], i) => (
              <li key={texto} className="flex gap-3">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-sky-50 text-xs font-semibold text-sky-700 ring-1 ring-sky-200">
                  {i + 1}
                </span>
                <div>
                  <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                    {ROLES_GOBERNANZA[rol as keyof typeof ROLES_GOBERNANZA]}
                  </p>
                  <p className="text-sm text-slate-700">{texto}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
        <div className="space-y-4">
          {[
            [
              BrainCircuit,
              "OE2 · Validación documental con IA",
              "OpenCV, Tesseract y PaddleOCR, VLM (Claude u Ollama qwen2.5vl), clasificador y NER BETO en ONNX, forense de imagen calibrado.",
            ],
            [
              Blocks,
              "OE3 · Contratos inteligentes",
              "Hyperledger Besu QBFT de 4 validadores, LeaseManager UUPS (ERC-5192) como registro de contratos y EAS con resolver del oráculo. El token de garantía queda como trabajo futuro.",
            ],
            [
              ShieldCheck,
              "OE4 · Oráculo, API y gateway",
              "Oráculo único escritor con transacciones prefirmadas e idempotentes, clave en Vault, API NestJS hexagonal y Traefik con TLS.",
            ],
            [
              Database,
              "Privacidad por diseño",
              "Datos personales cifrados fuera de la cadena: on-chain solo viajan huellas con sal y hashes de motivos (ADR 0005 y 0018).",
            ],
          ].map(([Icono, titulo, texto]) => {
            const I = Icono as typeof Server;
            return (
              <div
                key={titulo as string}
                className="flex gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-600">
                  <I className="size-5" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-slate-900">{titulo as string}</p>
                  <p className="mt-1 text-sm text-slate-600">{texto as string}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
