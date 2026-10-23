import { randomUUID } from "node:crypto";
import esquemaAtestar from "@gobernanza/api-contract/events/internos/oraculo.atestar-documento.schema.json" with {
  type: "json",
};
import esquemaResultado from "@gobernanza/api-contract/events/internos/oraculo.resultado-atestacion.schema.json" with {
  type: "json",
};
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import type {
  CodigoDecision,
  CodigoTipoDocumento,
  Hex,
  ResultadoAtestacion,
  SolicitudAtestacion,
} from "../../domain/modelos.js";

/** Nombres de colas y trabajos (mensajes internos de `packages/api-contract/events/internos`). */
export const COLA_ATESTACIONES = "oraculo.atestaciones";
export const TRABAJO_ATESTAR = "atestar-documento";
export const COLA_RESULTADOS = "api.resultados-oraculo";
export const TRABAJO_RESULTADO = "resultado-atestacion";

interface MensajeAtestar {
  id: string;
  documentoId: string;
  receptor: Hex;
  resultado: {
    docHash: Hex;
    tipo: CodigoTipoDocumento;
    score: number;
    modelVersion: Hex;
    decision: CodigoDecision;
    emitidoEn: number;
  };
  firma: Hex;
}

const ajv = new Ajv2020({ allErrors: true });
addFormats.default(ajv);
const validarAtestar = ajv.compile<MensajeAtestar>(esquemaAtestar);
const validarResultado = ajv.compile(esquemaResultado);

export class MensajeInvalido extends Error {
  override readonly name = "MensajeInvalido";
}

/** Valida el mensaje contra el contrato y normaliza los hex a minúsculas. */
export function aSolicitud(datos: unknown): SolicitudAtestacion {
  if (!validarAtestar(datos)) throw new MensajeInvalido(ajv.errorsText(validarAtestar.errors));
  const { resultado } = datos;
  return {
    id: datos.id,
    documentoId: datos.documentoId,
    receptor: datos.receptor,
    firma: minusculas(datos.firma),
    resultado: {
      ...resultado,
      docHash: minusculas(resultado.docHash),
      modelVersion: minusculas(resultado.modelVersion),
    },
  };
}

/** Mensaje `oraculo.resultado-atestacion`; valida lo que se publica para no romper a la API. */
export function aMensajeResultado(resultado: ResultadoAtestacion, ocurridoEn: Date): Record<string, unknown> {
  const mensaje = { id: randomUUID(), ocurridoEn: ocurridoEn.toISOString(), ...resultado };
  if (!validarResultado(mensaje)) throw new MensajeInvalido(ajv.errorsText(validarResultado.errors));
  return mensaje;
}

const minusculas = (h: Hex): Hex => h.toLowerCase() as Hex;
