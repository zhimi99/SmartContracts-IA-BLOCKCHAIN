#!/usr/bin/env node
// Genera src/generado/api.ts desde packages/api-contract/openapi.yaml, la fuente de verdad de la API.
//
//   node scripts/generar.mjs              escribe el archivo
//   node scripts/generar.mjs --verificar  falla si el archivo guardado no coincide con openapi.yaml (CI)
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import openapiTS, { astToString } from "openapi-typescript";

const CONTRATO = new URL("../../api-contract/openapi.yaml", import.meta.url);
const DESTINO = fileURLToPath(new URL("../src/generado/api.ts", import.meta.url));
const ENCABEZADO = [
  "// Generado por scripts/generar.mjs desde packages/api-contract/openapi.yaml: no editar a mano.",
  "// Regenerar con `pnpm --filter @gobernanza/sdk generar`.",
  "",
].join("\n");

const generado = ENCABEZADO + astToString(await openapiTS(CONTRATO, { alphabetize: false }));

if (process.argv.includes("--verificar")) {
  let guardado = "";
  try {
    guardado = readFileSync(DESTINO, "utf8");
  } catch {
    // Sin archivo: se informa abajo como desactualizado.
  }
  if (guardado !== generado) {
    console.error(
      "src/generado/api.ts no coincide con openapi.yaml. Ejecute `pnpm --filter @gobernanza/sdk generar` y confirme el cambio.",
    );
    process.exit(1);
  }
  console.log("Tipos del SDK al día con openapi.yaml");
} else {
  writeFileSync(DESTINO, generado);
  console.log(`Tipos generados en ${DESTINO}`);
}
