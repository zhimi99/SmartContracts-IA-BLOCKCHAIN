/** Configuración de la consola desde las variables `VITE_*` (ver apps/web/.env.example). */
export type Modo = "local" | "simulado";

const env = import.meta.env;

export const configuracion = {
  /** API del módulo: por omisión, el proxy de Vite hacia la pila local (`/api` → :3000). */
  apiUrl: (env.VITE_GOBERNANZA_API_URL as string | undefined) || "/api",
  supabaseUrl: ((env.VITE_SUPABASE_URL as string | undefined) || "http://127.0.0.1:54321").replace(
    /\/+$/,
    "",
  ),
  supabaseAnonKey: (env.VITE_SUPABASE_ANON_KEY as string | undefined) ?? "",
  exploradorUrl: (env.VITE_EXPLORADOR_URL as string | undefined) || "http://127.0.0.1:3001",
  supabaseStudioUrl: (env.VITE_SUPABASE_STUDIO_URL as string | undefined) || "http://127.0.0.1:54323",
  /** Modo con el que abre la consola; se puede cambiar en la pantalla de ingreso. */
  modoInicial: (env.VITE_DEMO !== "1" && (env.VITE_MODO as string | undefined) === "local"
    ? "local"
    : env.VITE_SUPABASE_ANON_KEY
      ? "local"
      : "simulado") as Modo,
  /**
   * Demo publicada sin la pila (VITE_DEMO=1): solo el modo simulado. Las rutas las decide `enrutador`.
   */
  demo: env.VITE_DEMO === "1",
  /**
   * Dónde viven las rutas. «navegador»: en la URL, con enlaces directos y el QR de verificación pública; el
   * servidor debe devolver `index.html` en cualquier ruta. «memoria»: sin tocar la URL, para servir la consola
   * como un solo archivo. Por omisión, «memoria» en la demo y «navegador» en el resto.
   */
  enrutador: (env.VITE_ENRUTADOR === "navegador" || env.VITE_ENRUTADOR === "memoria"
    ? env.VITE_ENRUTADOR
    : env.VITE_DEMO === "1"
      ? "memoria"
      : "navegador") as "navegador" | "memoria",
  /**
   * Módulo de pagos del simulador (ADR 0030); apagado por defecto, como en la API. En modo local lo decide la API
   * con `API_PAGOS_HABILITADOS`, y la consola lo lee de cada contrato.
   */
  pagosHabilitados: env.VITE_PAGOS_HABILITADOS === "true",
  /** Milisegundos por paso del simulador (IA y oráculo). */
  retardoSimuladorMs: Number(env.VITE_SIMULADOR_RETARDO_MS ?? 1500),
};

export const DOMINIO_USUARIOS_PRUEBA = "bemani.local";
