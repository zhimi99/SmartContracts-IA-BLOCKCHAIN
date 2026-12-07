import { type ClienteGobernanza, crearCliente } from "@gobernanza/sdk";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createContext,
  Fragment,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ConfiguracionGobernanza, UsuarioGobernanza } from "./tipos";

interface ValorContexto {
  readonly api: ClienteGobernanza;
  readonly usuario: UsuarioGobernanza;
  readonly exploradorUrl: string | undefined;
  readonly directorio: ConfiguracionGobernanza["directorio"];
  readonly intervaloSeguimientoMs: number;
  /** Hasta cuándo se consulta seguido: lo extiende cada operación que responde 202. */
  readonly seguimientoHasta: number;
  /** Pide consultar seguido durante `ms` para reflejar el desenlace de una operación asíncrona. */
  readonly seguir: (ms?: number) => void;
  /** Módulo de pagos (ADR 0030); apagado por omisión. */
  readonly pagosHabilitados: boolean;
}

const Contexto = createContext<ValorContexto | null>(null);

export interface PropiedadesProveedor extends ConfiguracionGobernanza {
  readonly children: ReactNode;
  /** QueryClient de la plataforma anfitriona; por omisión el módulo usa uno propio y aislado. */
  readonly queryClient?: QueryClient;
}

/**
 * Raíz del módulo: el cliente del SDK con el token del anfitrión, el usuario y la caché de consultas. La API
 * aplica la matriz de permisos; aquí solo se decide qué acciones mostrar.
 */
export function ProveedorGobernanza({ children, queryClient, ...config }: PropiedadesProveedor) {
  // Una caché por usuario: al cambiar de sesión o de rol no debe quedar a la vista nada que el nuevo usuario
  // no pueda leer (la API responde 403, pero la caché del anterior seguiría mostrando sus datos).
  const sesion = `${config.usuario.id}|${config.usuario.rol ?? ""}`;
  const clientePropio = useMemo(() => cacheDeSesion(sesion), [sesion]);
  // Con el QueryClient del anfitrión, se quitan las consultas del módulo del usuario anterior.
  const sesionAnterior = useRef(sesion);
  if (queryClient && sesionAnterior.current !== sesion) {
    queryClient.removeQueries({ queryKey: ["gobernanza"] });
  }
  sesionAnterior.current = sesion;
  const obtenerToken = useRef(config.api.obtenerToken);
  obtenerToken.current = config.api.obtenerToken;
  const { baseUrl, fetch } = config.api;
  const api = useMemo(
    () =>
      crearCliente({
        baseUrl,
        token: () => obtenerToken.current(),
        ...(fetch ? { fetch } : {}),
      }),
    [baseUrl, fetch],
  );
  const [seguimientoHasta, setSeguimientoHasta] = useState(0);
  const seguir = useCallback((ms = 120_000) => setSeguimientoHasta(Date.now() + ms), []);
  const valor = useMemo<ValorContexto>(
    () => ({
      api,
      usuario: config.usuario,
      exploradorUrl: config.exploradorUrl?.replace(/\/+$/, ""),
      directorio: config.directorio,
      intervaloSeguimientoMs: config.intervaloSeguimientoMs ?? 2_000,
      seguimientoHasta,
      seguir,
      pagosHabilitados: config.pagosHabilitados === true,
    }),
    [
      api,
      config.usuario,
      config.exploradorUrl,
      config.directorio,
      config.intervaloSeguimientoMs,
      seguimientoHasta,
      seguir,
      config.pagosHabilitados,
    ],
  );
  return (
    <QueryClientProvider client={queryClient ?? clientePropio}>
      {/* La clave remonta las vistas con cada sesión: ningún panel abierto conserva datos del usuario anterior. */}
      <Contexto.Provider value={valor}>
        <Fragment key={sesion}>{children}</Fragment>
      </Contexto.Provider>
    </QueryClientProvider>
  );
}

export function useGobernanza(): ValorContexto {
  const valor = useContext(Contexto);
  if (!valor) throw new Error("useGobernanza debe usarse dentro de <ProveedorGobernanza>");
  return valor;
}

/** Caché de consultas propia del módulo para una sesión (`usuario|rol`). */
function cacheDeSesion(_sesion: string): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 5_000, retry: (fallos, error) => fallos < 2 && !esErrorDeCliente(error) },
    },
  });
}

function esErrorDeCliente(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 400 && status < 500 && status !== 429;
}
