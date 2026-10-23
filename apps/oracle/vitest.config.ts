import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: { name: "unit", include: ["test/unit/**/*.test.ts"] },
      },
      {
        // Requiere anvil y forge (Foundry), PostgreSQL y Redis: ver test/integracion/entorno.ts.
        test: {
          name: "integracion",
          include: ["test/integracion/**/*.test.ts"],
          globalSetup: ["test/integracion/entorno.ts"],
          testTimeout: 60_000,
          hookTimeout: 120_000,
          fileParallelism: false,
        },
      },
    ],
    coverage: {
      provider: "v8",
      include: ["src/**"],
      exclude: ["src/main.ts"],
      thresholds: { lines: 90, statements: 90, functions: 90, branches: 80 },
    },
  },
});
