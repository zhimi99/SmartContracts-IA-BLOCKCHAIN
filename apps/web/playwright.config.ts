import { defineConfig, devices } from "@playwright/test";

/**
 * Pruebas de punta a punta de la consola en modo simulado: recorren el flujo completo por rol sin la pila. El
 * flujo contra la pila real lo cubren las pruebas de integración de la API y `infra/local/cliente.mjs demo`.
 */
export default defineConfig({
  testDir: "e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://127.0.0.1:5174",
    trace: "off",
    screenshot: "only-on-failure",
    locale: "es-EC",
    timezoneId: "America/Guayaquil",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // IPv4 explícito: en el runner, «localhost» puede resolver solo a ::1 y la espera de la URL no llega.
    command: "pnpm exec vite --host 127.0.0.1 --port 5174 --strictPort",
    url: "http://127.0.0.1:5174",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    stdout: "pipe",
    env: { VITE_MODO: "simulado", VITE_SUPABASE_ANON_KEY: "", VITE_SIMULADOR_RETARDO_MS: "150" },
  },
});
