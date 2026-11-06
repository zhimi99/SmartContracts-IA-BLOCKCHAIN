import { ROLES_GOBERNANZA, type RolGobernanza } from "@gobernanza/ui";
import {
  BadgeCheck,
  Blocks,
  BrainCircuit,
  FlaskConical,
  LoaderCircle,
  LogIn,
  RotateCcw,
  Server,
} from "lucide-react";
import { type FormEvent, useState } from "react";
import { configuracion, DOMINIO_USUARIOS_PRUEBA } from "../configuracion";
import { useSesion } from "../sesion/sesion";

const ROLES = Object.keys(ROLES_GOBERNANZA) as RolGobernanza[];

const DESCRIPCION_ROL: Record<RolGobernanza, string> = {
  ADMIN: "Revisa casos dudosos, revoca, activa contratos y aprueba pagos",
  ARRENDADOR: "Crea el expediente, invita al arrendatario y firma",
  ARRENDATARIO: "Sube sus documentos, firma e informa pagos",
  AUDITOR: "Consulta expedientes y la bitácora completa",
};

/** Ingreso con los usuarios de prueba de Supabase local o al modo simulado, sin la pila. */
export function Ingreso() {
  const { modo, setModo } = useSesion();
  return (
    <div className="grid min-h-dvh lg:grid-cols-2">
      <section className="relative hidden overflow-hidden bg-slate-950 px-12 py-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="pointer-events-none absolute -top-40 -right-40 size-[36rem] rounded-full bg-sky-500/20 blur-3xl" />
        <div className="flex items-center gap-4">
          <img
            src={`${import.meta.env.BASE_URL}smartuz-logo.webp`}
            alt="Smartuz Digital Transformation"
            className="size-16 rounded-xl object-cover ring-1 ring-white/10"
          />
          <div>
            <p className="text-sm font-semibold tracking-wide text-sky-300 uppercase">Smartuz</p>
            <p className="text-xs text-slate-400">Socio de desarrollo del software</p>
          </div>
        </div>
        <div className="relative space-y-6">
          <h1 className="text-4xl leading-tight font-semibold">
            Gobernanza digital de arrendamientos con IA y blockchain
          </h1>
          <p className="max-w-lg text-slate-300">
            Consola del ecosistema de la tesis: validación documental con IA, atestaciones on-chain y
            contratos inteligentes en Hyperledger Besu, para la ciudad satélite BEMANI.
          </p>
          <ul className="grid max-w-lg gap-3 text-sm">
            {[
              [BrainCircuit, "Motor IDP: OCR, VLM, NER verificador y forense de imagen"],
              [BadgeCheck, "Oráculo con firmas EIP-712 y atestaciones EAS"],
              [Blocks, "LeaseManager: firmas, depósito en custodia, pagos y mora"],
            ].map(([Icono, texto]) => {
              const I = Icono as typeof BrainCircuit;
              return (
                <li
                  key={texto as string}
                  className="flex items-center gap-3 rounded-lg bg-white/5 px-4 py-3 ring-1 ring-white/10"
                >
                  <I className="size-5 text-sky-300" /> {texto as string}
                </li>
              );
            })}
          </ul>
        </div>
        <p className="relative text-xs text-slate-500">
          Tesis de maestría en Transformación Digital · Módulo de gobernanza v{__VERSION__}
        </p>
      </section>
      <section className="flex items-center justify-center bg-slate-50 px-4 py-10">
        <div className="w-full max-w-md space-y-6">
          <div className="lg:hidden">
            <img
              src={`${import.meta.env.BASE_URL}smartuz-logo.webp`}
              alt="Smartuz Digital Transformation"
              className="mx-auto size-20 rounded-xl object-cover"
            />
          </div>
          <div>
            <h2 className="text-2xl font-semibold text-slate-900">Ingresar</h2>
            <p className="mt-1 text-sm text-slate-500">Elija dónde probar el ecosistema.</p>
          </div>
          {!configuracion.demo && (
            <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-200/60 p-1" role="tablist">
              {(
                [
                  ["local", "Pila local", Server],
                  ["simulado", "Simulado", FlaskConical],
                ] as const
              ).map(([valor, texto, Icono]) => (
                <button
                  key={valor}
                  type="button"
                  role="tab"
                  aria-selected={modo === valor}
                  onClick={() => setModo(valor)}
                  className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition ${modo === valor ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}
                >
                  <Icono className="size-4" /> {texto}
                </button>
              ))}
            </div>
          )}
          {modo === "local" ? <FormularioLocal /> : <IngresoSimulado />}
        </div>
      </section>
    </div>
  );
}

function FormularioLocal() {
  const { ingresar } = useSesion();
  const [correo, setCorreo] = useState(`arrendador@${DOMINIO_USUARIOS_PRUEBA}`);
  const [contrasena, setContrasena] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setEnviando(true);
    ingresar(correo.trim(), contrasena)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setEnviando(false));
  };
  return (
    <form onSubmit={enviar} className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <p className="text-sm text-slate-600">
        Supabase Auth local con los usuarios{" "}
        <code className="rounded bg-slate-100 px-1">&lt;rol&gt;@{DOMINIO_USUARIOS_PRUEBA}</code>. La clave es{" "}
        <code className="rounded bg-slate-100 px-1">LOCAL_CLAVE_USUARIOS</code> de{" "}
        <code className="rounded bg-slate-100 px-1">infra/local/.env.local</code>.
      </p>
      <div className="flex flex-wrap gap-1.5">
        {ROLES.map((rol) => {
          const valor = `${rol.toLowerCase()}@${DOMINIO_USUARIOS_PRUEBA}`;
          return (
            <button
              key={rol}
              type="button"
              onClick={() => setCorreo(valor)}
              className={`rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${correo === valor ? "bg-sky-600 text-white ring-sky-600" : "text-slate-600 ring-slate-300 hover:bg-slate-50"}`}
            >
              {ROLES_GOBERNANZA[rol]}
            </button>
          );
        })}
      </div>
      <div className="space-y-1">
        <label htmlFor="correo" className="block text-sm font-medium text-slate-700">
          Correo
        </label>
        <input
          id="correo"
          type="email"
          autoComplete="username"
          required
          value={correo}
          onChange={(e) => setCorreo(e.target.value)}
          className="block w-full rounded-lg border-0 px-3 py-2 text-sm shadow-sm ring-1 ring-slate-300 ring-inset focus:ring-2 focus:ring-sky-600"
        />
      </div>
      <div className="space-y-1">
        <label htmlFor="clave" className="block text-sm font-medium text-slate-700">
          Clave
        </label>
        <input
          id="clave"
          type="password"
          autoComplete="current-password"
          required
          value={contrasena}
          onChange={(e) => setContrasena(e.target.value)}
          className="block w-full rounded-lg border-0 px-3 py-2 text-sm shadow-sm ring-1 ring-slate-300 ring-inset focus:ring-2 focus:ring-sky-600"
        />
      </div>
      {error && (
        <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={enviando}
        className="flex w-full items-center justify-center gap-2 rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-sky-700 disabled:opacity-60"
      >
        {enviando ? <LoaderCircle className="size-4 animate-spin" /> : <LogIn className="size-4" />} Ingresar
      </button>
    </form>
  );
}

function IngresoSimulado() {
  const { ingresarSimulado, simulador } = useSesion();
  const [reiniciado, setReiniciado] = useState(false);
  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <p className="text-sm text-slate-600">
        Sin la pila: la API, la IA y el oráculo se simulan en el navegador con datos sintéticos. Sirve para
        presentaciones; las pruebas reales se hacen con la pila local.
      </p>
      <div className="grid gap-2">
        {ROLES.map((rol) => (
          <button
            key={rol}
            type="button"
            onClick={() => void ingresarSimulado(rol)}
            className="flex items-center justify-between gap-3 rounded-lg px-4 py-3 text-left ring-1 ring-slate-200 transition hover:bg-sky-50 hover:ring-sky-300"
          >
            <span>
              <span className="block text-sm font-medium text-slate-900">
                Entrar como {ROLES_GOBERNANZA[rol].toLowerCase()}
              </span>
              <span className="block text-xs text-slate-500">{DESCRIPCION_ROL[rol]}</span>
            </span>
            <LogIn className="size-4 text-slate-400" />
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => {
          simulador.reiniciar();
          setReiniciado(true);
        }}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800"
      >
        <RotateCcw className="size-3.5" />{" "}
        {reiniciado ? "Datos simulados reiniciados" : "Reiniciar los datos simulados"}
      </button>
    </div>
  );
}
