import { type ClienteGobernanza, crearCliente } from "@gobernanza/sdk";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createContext, type ReactNode, useCallback, useContext, useMemo, useRef, useState } from "react";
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
  const [clientePropio] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 5_000, retry: (fallos, error) => fallos < 2 && !esErrorDeCliente(error) },
        },
      }),
  );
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
    }),
    [
      api,
      config.usuario,
      config.exploradorUrl,
      config.directorio,
      config.intervaloSeguimientoMs,
      seguimientoHasta,
      seguir,
    ],
  );
  return (
    <QueryClientProvider client={queryClient ?? clientePropio}>
      <Contexto.Provider value={valor}>{children}</Contexto.Provider>
    </QueryClientProvider>
  );
}

export function useGobernanza(): ValorContexto {
  const valor = useContext(Contexto);
  if (!valor) throw new Error("useGobernanza debe usarse dentro de <ProveedorGobernanza>");
  return valor;
}

function esErrorDeCliente(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 400 && status < 500 && status !== 429;
}
