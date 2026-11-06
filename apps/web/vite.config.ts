import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type ProxyOptions } from "vite";

const raiz = (ruta: string) => fileURLToPath(new URL(ruta, import.meta.url));
const version = (JSON.parse(readFileSync(raiz("../../package.json"), "utf8")) as { version: string }).version;

/**
 * Consola de demostración. En desarrollo y en `vite preview`, un proxy lleva `/api`, `/idp` y `/oraculo` a la pila
 * local (infra/local), así el navegador no necesita CORS. En producción la API va detrás del API Gateway, que sí
 * aplica CORS (ADR 0020).
 */
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, raiz("."), "GOBERNANZA_");
  const destino = (prefijo: string, url: string): Record<string, ProxyOptions> => ({
    [prefijo]: { target: url, changeOrigin: true, rewrite: (ruta) => ruta.slice(prefijo.length) || "/" },
  });
  const proxy = {
    ...destino("/api", env.GOBERNANZA_API_URL ?? "http://127.0.0.1:3000"),
    ...destino("/idp", env.GOBERNANZA_IDP_URL ?? "http://127.0.0.1:8000"),
    ...destino("/oraculo", env.GOBERNANZA_ORACULO_URL ?? "http://127.0.0.1:8081"),
  };
  return {
    plugins: [react(), tailwindcss()],
    define: { __VERSION__: JSON.stringify(version) },
    resolve: {
      // El módulo y el SDK se toman de su código fuente: la consola no necesita compilarlos antes.
      alias: {
        "@gobernanza/ui": raiz("../../packages/ui/src/index.ts"),
        "@gobernanza/sdk": raiz("../../packages/sdk/src/index.ts"),
      },
    },
    server: { port: 5173, strictPort: true, proxy },
    preview: { port: 4173, proxy },
    build: { sourcemap: true, chunkSizeWarningLimit: 900 },
  };
});
