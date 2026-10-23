import { randomUUID } from "node:crypto";
import esquemaAtestar from "@gobernanza/api-contract/events/internos/oraculo.atestar-documento.schema.json" with {
  type: "json",
};
import esquemaOperar from "@gobernanza/api-contract/events/internos/oraculo.operar-arriendo.schema.json" with {
  type: "json",
};
import esquemaResultado from "@gobernanza/api-contract/events/internos/oraculo.resultado-atestacion.schema.json" with {
  type: "json",
};
import esquemaResultadoOperacion from "@gobernanza/api-contract/events/internos/oraculo.resultado-operacion.schema.json" with {
  type: "json",
};
import esquemaRevocar from "@gobernanza/api-contract/events/internos/oraculo.revocar-atestacion.schema.json" with {
  type: "json",
};
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import type {
  DecisionArriendo,
  Instruccion,
  ResultadoOperacion,
  SolicitudOperacion,
  TipoOperacion,
} from "../../domain/arriendo.js";
import type {
  CodigoDecision,
  CodigoTipoDocumento,
  DecisionAdministrador,
  Hex,
  ResultadoAtestacion,
  SolicitudAtestacion,
  SolicitudRevocacion,
} from "../../domain/modelos.js";

/** Nombres de colas y trabajos (mensajes internos de `packages/api-contract/events/internos`). */
export const COLA_ATESTACIONES = "oraculo.atestaciones";
export const TRABAJO_ATESTAR = "atestar-documento";
export const TRABAJO_REVOCAR = "revocar-atestacion";
export const TRABAJO_OPERAR = "operar-arriendo";
export const COLA_RESULTADOS = "api.resultados-oraculo";
export const TRABAJO_RESULTADO = "resultado-atestacion";
export const TRABAJO_RESULTADO_OPERACION = "resultado-operacion";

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
  decisionAdministrador?: DecisionAdministrador;
}

interface MensajeOperar {
  id: string;
  operacionId: string;
  contratoId: string;
  operacion: TipoOperacion;
  parametros: Record<string, unknown>;
  decisionAdministrador?: DecisionArriendo & { firmante?: Hex };
}

/** Parámetros del mensaje para una operación: la instrucción sin su discriminante. */
type Parametros<T extends TipoOperacion> = Omit<Extract<Instruccion, { operacion: T }>, "operacion">;

const ajv = new Ajv2020({ allErrors: true });
addFormats.default(ajv);
const validarAtestar = ajv.compile<MensajeAtestar>(esquemaAtestar);
const validarRevocar = ajv.compile<SolicitudRevocacion & { firmante?: Hex }>(esquemaRevocar);
const validarResultado = ajv.compile(esquemaResultado);
const validarOperar = ajv.compile<MensajeOperar>(esquemaOperar);
const validarResultadoOperacion = ajv.compile(esquemaResultadoOperacion);

export class MensajeInvalido extends Error {
  override readonly name = "MensajeInvalido";
}

/** Valida el mensaje contra el contrato y normaliza los hex a minúsculas. */
export function aSolicitud(datos: unknown): SolicitudAtestacion {
  if (!validarAtestar(datos)) throw new MensajeInvalido(ajv.errorsText(validarAtestar.errors));
  const { resultado, decisionAdministrador: decision } = datos;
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
    ...(decision
      ? {
          decisionAdministrador: {
            docHash: minusculas(decision.docHash),
            resultadoDigest: minusculas(decision.resultadoDigest),
            decision: decision.decision,
            motivoHash: minusculas(decision.motivoHash),
            decididoEn: decision.decididoEn,
            firma: minusculas(decision.firma),
          },
        }
      : {}),
  };
}

/** Valida el mensaje `oraculo.revocar-atestacion` y normaliza los hex a minúsculas. */
export function aSolicitudRevocacion(datos: unknown): SolicitudRevocacion {
  if (!validarRevocar(datos)) throw new MensajeInvalido(ajv.errorsText(validarRevocar.errors));
  return {
    id: datos.id,
    documentoId: datos.documentoId,
    easUid: minusculas(datos.easUid),
    docHash: minusculas(datos.docHash),
    motivoHash: minusculas(datos.motivoHash),
    decididoEn: datos.decididoEn,
    firma: minusculas(datos.firma),
  };
}

/** Valida el mensaje `oraculo.operar-arriendo` y normaliza los hex a minúsculas. */
export function aSolicitudOperacion(datos: unknown): SolicitudOperacion {
  if (!validarOperar(datos)) throw new MensajeInvalido(ajv.errorsText(validarOperar.errors));
  const { decisionAdministrador: decision } = datos;
  return {
    id: datos.id,
    operacionId: datos.operacionId,
    contratoId: datos.contratoId,
    instruccion: aInstruccion(datos.operacion, datos.parametros),
    ...(decision
      ? {
          decisionAdministrador: {
            leaseId: decision.leaseId,
            parametrosHash: minusculas(decision.parametrosHash),
            motivoHash: minusculas(decision.motivoHash),
            decididoEn: decision.decididoEn,
            firma: minusculas(decision.firma),
          },
        }
      : {}),
  };
}

/** El esquema ya validó la forma de los parámetros de cada operación; aquí solo se copian y se normalizan. */
function aInstruccion(operacion: TipoOperacion, parametros: Record<string, unknown>): Instruccion {
  switch (operacion) {
    case "CREAR": {
      const { terminos, atestaciones, calendario } = parametros as unknown as Parametros<"CREAR">;
      return {
        operacion,
        terminos: {
          ...terminos,
          arrendador: minusculas(terminos.arrendador),
          arrendatario: minusculas(terminos.arrendatario),
        },
        atestaciones: atestaciones.map(minusculas),
        calendario: [...calendario],
      };
    }
    case "FIRMAR":
      return { operacion, firma: minusculas((parametros as unknown as Parametros<"FIRMAR">).firma) };
    case "ACTIVAR":
      return { operacion };
    case "REGISTRAR_PAGO": {
      const { periodo, pagadoEn } = parametros as unknown as Parametros<"REGISTRAR_PAGO">;
      return { operacion, periodo, pagadoEn };
    }
    case "MARCAR_MORA":
      return { operacion, periodo: (parametros as unknown as Parametros<"MARCAR_MORA">).periodo };
    case "LIQUIDAR_DEUDA":
      return { operacion, monto: (parametros as unknown as Parametros<"LIQUIDAR_DEUDA">).monto };
    case "TERMINAR":
      return { operacion, motivo: (parametros as unknown as Parametros<"TERMINAR">).motivo };
  }
}

/** Mensaje `oraculo.resultado-operacion`; valida lo que se publica para no romper a la API. */
export function aMensajeResultadoOperacion(
  resultado: ResultadoOperacion,
  ocurridoEn: Date,
): Record<string, unknown> {
  const mensaje = { id: randomUUID(), ocurridoEn: ocurridoEn.toISOString(), ...resultado };
  if (!validarResultadoOperacion(mensaje)) {
    throw new MensajeInvalido(ajv.errorsText(validarResultadoOperacion.errors));
  }
  return mensaje;
}

/** Mensaje `oraculo.resultado-atestacion`; valida lo que se publica para no romper a la API. */
export function aMensajeResultado(resultado: ResultadoAtestacion, ocurridoEn: Date): Record<string, unknown> {
  const mensaje = { id: randomUUID(), ocurridoEn: ocurridoEn.toISOString(), ...resultado };
  if (!validarResultado(mensaje)) throw new MensajeInvalido(ajv.errorsText(validarResultado.errors));
  return mensaje;
}

const minusculas = (h: Hex): Hex => h.toLowerCase() as Hex;
