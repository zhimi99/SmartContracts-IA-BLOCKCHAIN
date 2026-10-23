import esquemaEvento from "@gobernanza/api-contract/events/evento-webhook.schema.json" with { type: "json" };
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
import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import type { ResultadoOperacion } from "../../domain/contrato.js";
import type { ResultadoOraculo } from "../../domain/documento.js";
import type { EstadoArriendo, EventoDominio, Hex, TipoOperacion } from "../../domain/modelos.js";
import type { MensajeSaliente } from "../../domain/puertos.js";

/** Colas y trabajos (ADR 0017). Los del oráculo coinciden con `apps/oracle/src/infrastructure/cola`. */
export const COLA_VALIDACIONES = "api.validaciones";
export const TRABAJO_VALIDAR = "validar-documento";
export const COLA_ORACULO = "oraculo.atestaciones";
export const COLA_RESULTADOS_ORACULO = "api.resultados-oraculo";
export const TRABAJO_RESULTADO_ATESTACION = "resultado-atestacion";
export const TRABAJO_RESULTADO_OPERACION = "resultado-operacion";
export const COLA_EVENTOS = "api.eventos";
export const TRABAJO_EVENTO = "evento-dominio";
export const COLA_WEBHOOKS = "api.webhooks";
export const TRABAJO_ENTREGA = "entregar-webhook";

export class MensajeInvalido extends Error {
  override readonly name = "MensajeInvalido";
}

// Los `if` de los esquemas del contrato acotan propiedades sin repetir su tipo.
const ajv = new Ajv2020({ allErrors: true, strictTypes: false });
addFormats.default(ajv);
const salientes: Record<string, ValidateFunction> = {
  "atestar-documento": ajv.compile(esquemaAtestar),
  "revocar-atestacion": ajv.compile(esquemaRevocar),
  "operar-arriendo": ajv.compile(esquemaOperar),
  "evento-dominio": ajv.compile(esquemaEvento),
};
const validarResultado = ajv.compile<MensajeResultado>(esquemaResultado);
const validarResultadoOperacion = ajv.compile<MensajeResultadoOperacion>(esquemaResultadoOperacion);

/**
 * Valida contra el contrato lo que la API deja en el outbox para el oráculo o los webhooks: un mensaje mal
 * formado falla dentro de la transacción del caso de uso, antes de llegar a la cola.
 */
export function validarSaliente(mensaje: MensajeSaliente): void {
  const validar = salientes[mensaje.trabajo];
  if (validar && !validar(mensaje.datos)) {
    throw new MensajeInvalido(`${mensaje.trabajo}: ${ajv.errorsText(validar.errors)}`);
  }
}

interface MensajeResultado {
  id: string;
  documentoId: string;
  estado: ResultadoOraculo["estado"];
  ocurridoEn: string;
  easUid?: Hex;
  txHash?: Hex;
  bloque?: number;
  receptor?: Hex;
  revisor?: Hex;
  revocador?: Hex;
  motivo?: string;
  detalle?: string;
}

/** `oraculo.resultado-atestacion` validado contra el contrato y convertido al dominio. */
export function aResultadoOraculo(datos: unknown): ResultadoOraculo {
  if (!validarResultado(datos)) throw new MensajeInvalido(ajv.errorsText(validarResultado.errors));
  const m = datos;
  const base = { documentoId: m.documentoId, ocurridoEn: new Date(m.ocurridoEn) };
  const hex = (valor: Hex | undefined) => valor?.toLowerCase() as Hex;
  switch (m.estado) {
    case "ATESTADO":
      return {
        ...base,
        estado: "ATESTADO",
        easUid: hex(m.easUid),
        txHash: hex(m.txHash),
        bloque: m.bloque ?? 0,
        receptor: hex(m.receptor),
        ...(m.revisor ? { revisor: hex(m.revisor) } : {}),
      };
    case "REVOCADO":
      return {
        ...base,
        estado: "REVOCADO",
        easUid: hex(m.easUid),
        txHash: hex(m.txHash),
        bloque: m.bloque ?? 0,
        revocador: hex(m.revocador),
      };
    default:
      return {
        ...base,
        estado: m.estado,
        motivo: m.motivo ?? "",
        ...(m.detalle ? { detalle: m.detalle } : {}),
      };
  }
}

interface MensajeResultadoOperacion {
  id: string;
  operacionId: string;
  contratoId: string;
  operacion: TipoOperacion;
  estado: "EJECUTADA" | "RECHAZADA";
  ocurridoEn: string;
  leaseId?: string;
  txHash?: Hex;
  bloque?: number;
  efecto?: {
    firmante?: Hex;
    periodo?: number;
    multa?: string;
    aArrendador?: string;
    aArrendatario?: string;
  };
  arriendo?: { estado: EstadoArriendo; periodosPagados: number; deuda: string };
  autorizador?: Hex;
  motivo?: string;
  detalle?: string;
}

/** `oraculo.resultado-operacion` validado contra el contrato y convertido al dominio (montos en `bigint`). */
export function aResultadoOperacion(datos: unknown): ResultadoOperacion {
  if (!validarResultadoOperacion(datos)) {
    throw new MensajeInvalido(ajv.errorsText(validarResultadoOperacion.errors));
  }
  const m = datos;
  const hex = (valor: Hex) => valor.toLowerCase() as Hex;
  const base = {
    operacionId: m.operacionId,
    contratoId: m.contratoId,
    tipo: m.operacion,
    ocurridoEn: new Date(m.ocurridoEn),
  };
  if (m.estado === "RECHAZADA") {
    return {
      ...base,
      estado: "RECHAZADA",
      motivo: m.motivo ?? "",
      ...(m.detalle ? { detalle: m.detalle } : {}),
      ...(m.txHash ? { txHash: hex(m.txHash) } : {}),
    };
  }
  // El esquema exige leaseId, txHash, bloque, efecto y arriendo en una operación EJECUTADA.
  const { efecto = {}, arriendo = { estado: "VALIDADO", periodosPagados: 0, deuda: "0" } } = m;
  return {
    ...base,
    estado: "EJECUTADA",
    leaseId: m.leaseId ?? "",
    txHash: hex(m.txHash ?? "0x"),
    bloque: m.bloque ?? 0,
    efecto: {
      ...(efecto.firmante ? { firmante: hex(efecto.firmante) } : {}),
      ...(efecto.periodo === undefined ? {} : { periodo: efecto.periodo }),
      ...(efecto.multa === undefined ? {} : { multa: BigInt(efecto.multa) }),
      ...(efecto.aArrendador === undefined ? {} : { aArrendador: BigInt(efecto.aArrendador) }),
      ...(efecto.aArrendatario === undefined ? {} : { aArrendatario: BigInt(efecto.aArrendatario) }),
    },
    arriendo: {
      estado: arriendo.estado,
      periodosPagados: arriendo.periodosPagados,
      deuda: BigInt(arriendo.deuda),
    },
    ...(m.autorizador ? { autorizador: hex(m.autorizador) } : {}),
  };
}

/** Evento de dominio de la cola `api.eventos` (lo publicó la propia API, ya validado). */
export function aEventoDominio(datos: unknown): EventoDominio {
  const validar = salientes["evento-dominio"];
  if (validar && !validar(datos)) throw new MensajeInvalido(ajv.errorsText(validar.errors));
  return datos as EventoDominio;
}
