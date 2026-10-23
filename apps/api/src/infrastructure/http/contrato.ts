import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Ajv2020, type ErrorObject, type ValidateFunction } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { parse } from "yaml";

/**
 * Validación desde el contrato (ADR 0017): los cuerpos de las peticiones se validan con los esquemas de
 * `openapi.yaml`, sin DTO duplicados. Las pruebas usan los mismos esquemas para validar las respuestas.
 */

interface Operacion {
  operationId?: string;
  requestBody?: { content?: Record<string, { schema?: unknown }> };
  responses?: Record<string, { content?: Record<string, { schema?: unknown }>; $ref?: string }>;
}

interface DocumentoOpenApi {
  paths: Record<string, Record<string, Operacion>>;
  components: {
    schemas: Record<string, unknown>;
    responses: Record<string, { content?: Record<string, { schema?: unknown }> }>;
  };
}

const ruta = fileURLToPath(import.meta.resolve("@gobernanza/api-contract/openapi.yaml"));
export const OPENAPI = parse(readFileSync(ruta, "utf8")) as DocumentoOpenApi;

const esquemas: Record<string, unknown> = { ...OPENAPI.components.schemas };
for (const metodos of Object.values(OPENAPI.paths)) {
  for (const op of Object.values(metodos)) {
    if (!op.operationId) continue;
    const cuerpo = op.requestBody?.content?.["application/json"]?.schema;
    if (cuerpo) esquemas[`cuerpo:${op.operationId}`] = cuerpo;
    for (const [codigo, respuesta] of Object.entries(op.responses ?? {})) {
      const contenido = respuesta.$ref
        ? OPENAPI.components.responses[respuesta.$ref.split("/").at(-1) ?? ""]?.content
        : respuesta.content;
      const esquema = Object.values(contenido ?? {})[0]?.schema;
      if (esquema) esquemas[`respuesta:${op.operationId}:${codigo}`] = esquema;
    }
  }
}

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats.default(ajv);
ajv.addSchema({ $id: "openapi.json", components: { schemas: esquemas } });

function validador(nombre: string): ValidateFunction {
  const validar = ajv.getSchema(
    `openapi.json#/components/schemas/${nombre.replaceAll("~", "~0").replaceAll("/", "~1")}`,
  );
  if (!validar) throw new Error(`El contrato no define ${nombre}`);
  return validar;
}

export interface Resultado {
  readonly valido: boolean;
  readonly errores: readonly string[];
}

function resultado(validar: ValidateFunction, datos: unknown): Resultado {
  const valido = validar(datos) as boolean;
  return { valido, errores: valido ? [] : (validar.errors ?? []).map(describir) };
}

function describir(e: ErrorObject): string {
  return `${e.instancePath || "(cuerpo)"} ${e.message ?? "no cumple el contrato"}`.trim();
}

/** Valida el cuerpo JSON de una operación (`operationId`) contra su `requestBody`. */
export function validarCuerpo(operationId: string, cuerpo: unknown): Resultado {
  return resultado(validador(`cuerpo:${operationId}`), cuerpo);
}

/** Valida la respuesta de una operación para un código de estado (pruebas de contrato). */
export function validarRespuesta(operationId: string, codigo: number, cuerpo: unknown): Resultado {
  return resultado(validador(`respuesta:${operationId}:${codigo}`), cuerpo);
}

/** Valida contra un esquema de `components.schemas`. */
export function validarEsquema(nombre: string, datos: unknown): Resultado {
  return resultado(validador(nombre), datos);
}
