import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./prisma/client.js";

/** Cliente Prisma 7 sin motor nativo, sobre `pg` (ADR 0017). */
export function crearPrisma(url: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}
