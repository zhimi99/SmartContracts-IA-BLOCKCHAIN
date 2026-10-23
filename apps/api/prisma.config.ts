import { defineConfig } from "prisma/config";

// `prisma generate` no necesita base de datos; las migraciones usan DATABASE_URL (ver .env.example).
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: process.env.DATABASE_URL ?? "postgresql://localhost:5432/gobernanza" },
});
