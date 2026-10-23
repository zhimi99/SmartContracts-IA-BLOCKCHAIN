import { defineConfig } from "vitest/config";

export default defineConfig({
  // NestJS usa decoradores heredados (experimentalDecorators); los tokens de inyección son explícitos.
  oxc: { decorator: { legacy: true } },
  test: {
    projects: [
      {
        extends: true,
        test: { name: "unit", include: ["test/unit/**/*.test.ts"] },
      },
      {
        // Requiere PostgreSQL (rol con CREATEDB) y Redis: ver test/integracion/entorno.ts.
        extends: true,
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
      exclude: ["src/main.ts", "src/infrastructure/persistencia/prisma/**"],
      thresholds: { lines: 90, statements: 90, functions: 90, branches: 80 },
    },
  },
});
