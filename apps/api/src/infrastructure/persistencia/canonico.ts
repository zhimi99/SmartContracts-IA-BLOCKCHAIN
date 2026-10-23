import { createHash } from "node:crypto";
import type { Hex } from "../../domain/modelos.js";

/** JSON con las claves ordenadas: el mismo objeto da siempre el mismo texto, y por lo tanto el mismo hash. */
export function jsonCanonico(valor: unknown): string {
  return JSON.stringify(valor, (_, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
}

export function sha256Hex(texto: string): Hex {
  return `0x${createHash("sha256").update(texto).digest("hex")}`;
}
