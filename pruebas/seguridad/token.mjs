// Emite un JWT HS256 de Supabase para las herramientas que no lo firman solas (OWASP ZAP).
//   node pruebas/seguridad/token.mjs <ROL> [sub]   con SUPABASE_JWT_SECRET y SUPABASE_JWT_ISSUER en el entorno
import { createHmac, randomUUID } from "node:crypto";

const [rol = "ADMIN", sub = randomUUID()] = process.argv.slice(2);
const secreto = process.env.SUPABASE_JWT_SECRET;
if (!secreto) throw new Error("Falta SUPABASE_JWT_SECRET (pruebas/preparar-entorno.sh)");

const b64url = (valor) => Buffer.from(JSON.stringify(valor)).toString("base64url");
const ahora = Math.floor(Date.now() / 1000);
const sinFirma = `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({
  iss: process.env.SUPABASE_JWT_ISSUER ?? "https://pruebas.supabase.local/auth/v1",
  aud: process.env.SUPABASE_JWT_AUDIENCE ?? "authenticated",
  sub,
  role: "authenticated",
  gobernanza_role: rol,
  aal: "aal2",
  iat: ahora,
  exp: ahora + 2 * 3600,
})}`;
process.stdout.write(`${sinFirma}.${createHmac("sha256", secreto).update(sinFirma).digest("base64url")}`);
