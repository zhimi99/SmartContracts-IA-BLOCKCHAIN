import type { EntradaDirectorio, RolGobernanza, UsuarioGobernanza } from "@gobernanza/ui";
import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { configuracion, DOMINIO_USUARIOS_PRUEBA, type Modo } from "../configuracion";
import { SimuladorApi } from "../simulador/api";
import { USUARIOS_SIMULADOS } from "../simulador/estado";

const ROLES: readonly RolGobernanza[] = ["ADMIN", "ARRENDADOR", "ARRENDATARIO", "AUDITOR"];
const CLAVE_MODO = "gobernanza.consola.modo";
const CLAVE_DIRECTORIO = "gobernanza.consola.directorio";
const CLAVE_SIMULADO = "gobernanza.consola.simulado";
// Solo en esta pestaña: la clave de los usuarios de prueba locales, para cambiar de rol sin escribirla otra vez.
const CLAVE_CONTRASENA = "gobernanza.consola.clave-pruebas";

export interface Sesion {
  readonly modo: Modo;
  readonly usuario: UsuarioGobernanza & { readonly correo: string };
  readonly obtenerToken: () => Promise<string>;
  readonly fetch?: (peticion: Request) => Promise<Response>;
  readonly directorio: (texto: string) => Promise<readonly EntradaDirectorio[]>;
}

interface ValorSesion {
  readonly sesion: Sesion | null;
  readonly cargando: boolean;
  readonly modo: Modo;
  readonly setModo: (modo: Modo) => void;
  readonly ingresar: (correo: string, contrasena: string) => Promise<void>;
  readonly ingresarSimulado: (rol: RolGobernanza) => Promise<void>;
  /** Cambia al usuario de prueba de otro rol: en local, con la clave guardada en esta pestaña. */
  readonly cambiarRol: (rol: RolGobernanza) => Promise<void>;
  readonly puedeCambiarRol: boolean;
  readonly salir: () => Promise<void>;
  readonly simulador: SimuladorApi;
}

const Contexto = createContext<ValorSesion | null>(null);

const leer = (almacen: Storage | undefined, clave: string) => {
  try {
    return almacen?.getItem(clave) ?? null;
  } catch {
    return null;
  }
};
const escribir = (almacen: Storage | undefined, clave: string, valor: string | null) => {
  try {
    if (valor === null) almacen?.removeItem(clave);
    else almacen?.setItem(clave, valor);
  } catch {
    // Sin almacenamiento disponible: la consola funciona igual, solo sin recordar.
  }
};

/** El rol llega en `app_metadata.gobernanza_role` del JWT de Supabase (ADR 0004). */
function rolDe(sesion: Session): RolGobernanza | null {
  const rol = (sesion.user.app_metadata as Record<string, unknown> | undefined)?.gobernanza_role;
  return ROLES.includes(rol as RolGobernanza) ? (rol as RolGobernanza) : null;
}

type Directorio = Partial<Record<RolGobernanza, { id: string; correo: string }>>;

function leerDirectorio(): Directorio {
  try {
    return JSON.parse(leer(globalThis.localStorage, CLAVE_DIRECTORIO) ?? "{}") as Directorio;
  } catch {
    return {};
  }
}

/** Usuario de prueba para el formulario de invitación, con el rol de parte que le corresponde. */
function entrada(id: string, etiqueta: string, rol: string): EntradaDirectorio {
  return rol === "ARRENDADOR" || rol === "ARRENDATARIO"
    ? { id, etiqueta, rolSugerido: rol }
    : { id, etiqueta };
}

/**
 * Un solo cliente de Supabase para toda la consola, creado al cargar el módulo: dentro de un hook, StrictMode lo
 * crearía dos veces en desarrollo y Supabase avisaría de varias instancias de GoTrueClient.
 */
const SUPABASE: SupabaseClient | null = configuracion.supabaseAnonKey
  ? createClient(configuracion.supabaseUrl, configuracion.supabaseAnonKey)
  : null;

export function ProveedorSesion({ children }: { readonly children: ReactNode }) {
  const [modo, setModoEstado] = useState<Modo>(() =>
    configuracion.demo
      ? "simulado"
      : ((leer(globalThis.localStorage, CLAVE_MODO) as Modo | null) ?? configuracion.modoInicial),
  );
  const [simulador] = useState(
    () =>
      new SimuladorApi({
        retardoMs: configuracion.retardoSimuladorMs,
        pagosHabilitados: configuracion.pagosHabilitados,
      }),
  );
  const supabase = SUPABASE;
  const [supa, setSupa] = useState<Session | null>(null);
  const [rolSimulado, setRolSimulado] = useState<RolGobernanza | null>(
    () => leer(globalThis.sessionStorage, CLAVE_SIMULADO) as RolGobernanza | null,
  );
  const [cargando, setCargando] = useState(true);

  useEffect(() => {
    if (!supabase) {
      setCargando(false);
      return;
    }
    void supabase.auth.getSession().then(({ data }) => {
      setSupa(data.session);
      setCargando(false);
    });
    const { data } = supabase.auth.onAuthStateChange((_evento, sesion) => setSupa(sesion));
    return () => data.subscription.unsubscribe();
  }, []);

  const setModo = useCallback((nuevo: Modo) => {
    escribir(globalThis.localStorage, CLAVE_MODO, nuevo);
    setModoEstado(nuevo);
  }, []);

  /** Aprende los ids de los usuarios de prueba para ofrecerlos al invitar partes. */
  const aprenderDirectorio = useCallback(async (contrasena: string) => {
    if (!supabase) return;
    const directorio = leerDirectorio();
    if (ROLES.every((rol) => directorio[rol])) return;
    // Sin un segundo cliente de Supabase (avisaría de varias instancias de GoTrueClient): basta con pedir el
    // token de cada usuario de prueba a Auth y leer su id, sin guardar la sesión.
    for (const rol of ROLES) {
      const correo = `${rol.toLowerCase()}@${DOMINIO_USUARIOS_PRUEBA}`;
      try {
        const r = await fetch(`${configuracion.supabaseUrl}/auth/v1/token?grant_type=password`, {
          method: "POST",
          headers: { apikey: configuracion.supabaseAnonKey, "content-type": "application/json" },
          body: JSON.stringify({ email: correo, password: contrasena }),
        });
        const datos = r.ok ? ((await r.json()) as { user?: { id?: string } }) : null;
        if (datos?.user?.id) directorio[rol] = { id: datos.user.id, correo };
      } catch {
        // Supabase no responde: el formulario de invitación acepta el id a mano.
      }
    }
    escribir(globalThis.localStorage, CLAVE_DIRECTORIO, JSON.stringify(directorio));
  }, []);

  const ingresar = useCallback(
    async (correo: string, contrasena: string) => {
      if (!supabase)
        throw new Error("Falta VITE_SUPABASE_ANON_KEY: ejecute `infra/local/local.sh preparar`.");
      const { data, error } = await supabase.auth.signInWithPassword({ email: correo, password: contrasena });
      if (error)
        throw new Error(
          error.message === "Invalid login credentials" ? "Correo o clave incorrectos." : error.message,
        );
      if (data.session && !rolDe(data.session)) {
        await supabase.auth.signOut();
        throw new Error("El usuario no tiene rol de gobernanza (app_metadata.gobernanza_role).");
      }
      if (correo.endsWith(`@${DOMINIO_USUARIOS_PRUEBA}`)) {
        escribir(globalThis.sessionStorage, CLAVE_CONTRASENA, contrasena);
        void aprenderDirectorio(contrasena);
      }
    },
    [aprenderDirectorio],
  );

  const ingresarSimulado = useCallback(
    async (rol: RolGobernanza) => {
      await simulador.sembrar();
      escribir(globalThis.sessionStorage, CLAVE_SIMULADO, rol);
      setRolSimulado(rol);
    },
    [simulador],
  );

  const salir = useCallback(async () => {
    escribir(globalThis.sessionStorage, CLAVE_SIMULADO, null);
    escribir(globalThis.sessionStorage, CLAVE_CONTRASENA, null);
    setRolSimulado(null);
    if (supabase) await supabase.auth.signOut();
  }, []);

  const cambiarRol = useCallback(
    async (rol: RolGobernanza) => {
      if (modo === "simulado") return ingresarSimulado(rol);
      const contrasena = leer(globalThis.sessionStorage, CLAVE_CONTRASENA);
      if (!contrasena) throw new Error("Ingrese de nuevo para cambiar de rol.");
      await ingresar(`${rol.toLowerCase()}@${DOMINIO_USUARIOS_PRUEBA}`, contrasena);
    },
    [modo, ingresar, ingresarSimulado],
  );

  const sesion = useMemo<Sesion | null>(() => {
    if (modo === "simulado") {
      const usuario = USUARIOS_SIMULADOS.find((u) => u.rol === rolSimulado);
      if (!usuario) return null;
      return {
        modo,
        usuario: { id: usuario.id, rol: usuario.rol, nombre: usuario.correo, correo: usuario.correo },
        obtenerToken: async () => `simulado.${usuario.rol}`,
        fetch: simulador.fetch,
        directorio: async () =>
          USUARIOS_SIMULADOS.filter(
            (u) => u.id !== usuario.id && u.rol !== "ADMIN" && u.rol !== "AUDITOR",
          ).map((u) => entrada(u.id, u.correo, u.rol)),
      };
    }
    if (!supa || !supabase) return null;
    const correo = supa.user.email ?? supa.user.id;
    return {
      modo,
      usuario: { id: supa.user.id, rol: rolDe(supa), nombre: correo, correo },
      obtenerToken: async () => (await supabase.auth.getSession()).data.session?.access_token ?? "",
      directorio: async () =>
        Object.entries(leerDirectorio())
          .filter(([rol, u]) => u && u.id !== supa.user.id && rol !== "ADMIN" && rol !== "AUDITOR")
          .map(([rol, u]) => entrada(u?.id ?? "", u?.correo ?? "", rol)),
    };
  }, [modo, rolSimulado, simulador, supa]);

  const valor: ValorSesion = {
    sesion,
    cargando: modo === "local" && cargando,
    modo,
    setModo,
    ingresar,
    ingresarSimulado,
    cambiarRol,
    puedeCambiarRol: modo === "simulado" || !!leer(globalThis.sessionStorage, CLAVE_CONTRASENA),
    salir,
    simulador,
  };
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export function useSesion(): ValorSesion {
  const valor = useContext(Contexto);
  if (!valor) throw new Error("useSesion debe usarse dentro de <ProveedorSesion>");
  return valor;
}
