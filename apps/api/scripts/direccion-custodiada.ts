/**
 * Imprime la dirección custodiada de un usuario (ADR 0018), por ejemplo para agregar un administrador a
 * `ORACULO_ADMINISTRADORES` del oráculo:
 *
 *   API_SEMILLA_CUSTODIA=... pnpm --filter @gobernanza/api cuenta:direccion <id de Supabase>
 */
import { CustodiaHkdf } from "../src/infrastructure/custodia/custodia-hkdf.js";

const [usuarioId] = process.argv.slice(2);
const semilla = process.env.API_SEMILLA_CUSTODIA?.replace(/^0x/, "") ?? "";
if (!usuarioId || !/^[0-9a-fA-F]{64}$/.test(semilla)) {
  console.error("Uso: API_SEMILLA_CUSTODIA=<32 bytes hex> cuenta:direccion <usuarioId>");
  process.exit(1);
}
// El chainId no interviene en la dirección, solo en las firmas.
console.log(new CustodiaHkdf(Buffer.from(semilla, "hex"), 1).direccion(usuarioId));
