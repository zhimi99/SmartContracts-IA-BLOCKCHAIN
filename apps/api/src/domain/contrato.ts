import { Conflicto, Prohibido, SolicitudInvalida } from "./errores.js";
import { parteDe } from "./expediente.js";
import type {
  ArriendoRegistrado,
  Contrato,
  EfectoOperacion,
  EstadoArriendo,
  EstadoContrato,
  Expediente,
  Fecha,
  Hex,
  OperacionContrato,
  ParametrosOperacion,
  RolFirmante,
  TipoEvento,
  TipoOperacion,
  Vencimiento,
} from "./modelos.js";
import { esUsuario, type Principal } from "./principal.js";
import type { ParametrosDecision } from "./puertos.js";

/**
 * Reglas del contrato de arriendo (ADR 0016 y 0019). El estado on-chain manda: después de BORRADOR, el
 * contrato toma el estado que informa el oráculo en cada resultado. Las funciones son puras.
 */

export const SEGUNDOS_POR_DIA = 86_400;

/** Tope de períodos del calendario que acepta el oráculo. */
export const MAXIMO_PERIODOS = 600;

/** 15 dígitos enteros: cabe en un BIGINT de PostgreSQL en centavos y sobra para un canon. */
const DINERO = /^(\d{1,15})(?:\.(\d{1,2}))?$/;

/** `"450.5"` → `45050n` centavos. */
export function aCentavos(monto: string): bigint {
  const partes = DINERO.exec(monto);
  if (!partes) throw new SolicitudInvalida(`Monto fuera de rango: ${monto}`);
  const [, enteros = "0", decimales = ""] = partes;
  return BigInt(enteros) * 100n + BigInt(decimales.padEnd(2, "0"));
}

/** `45050n` → `"450.50"`. */
export function aMonto(centavos: bigint): string {
  const texto = centavos.toString().padStart(3, "0");
  return `${texto.slice(0, -2)}.${texto.slice(-2)}`;
}

/** Segundos Unix de las 00:00 UTC de la fecha. */
export function segundosDe(fecha: Fecha): number {
  return Math.floor(aDate(fecha).getTime() / 1000);
}

/** La fecha UTC de un instante. */
export function fechaDe(instante: Date): Fecha {
  return instante.toISOString().slice(0, 10);
}

function aDate(fecha: Fecha): Date {
  const [anio, mes, dia] = fecha.split("-").map(Number);
  const fechaUtc = new Date(Date.UTC(anio ?? Number.NaN, (mes ?? Number.NaN) - 1, dia ?? Number.NaN));
  if (Number.isNaN(fechaUtc.getTime()) || fechaDe(fechaUtc) !== fecha) {
    throw new SolicitudInvalida(`Fecha inválida: ${fecha}`);
  }
  return fechaUtc;
}

/**
 * Calendario del contrato (ADR 0019): un período por cada mes que empieza antes de `fin`, contado desde
 * `inicio`. Cada período vence el día `diaDePago`: del mismo mes si el día de inicio no lo supera, o del mes
 * siguiente si lo supera. Así hay un vencimiento por mes, en orden creciente y dentro del plazo, como exige
 * el oráculo.
 */
export function calcularCalendario(inicio: Fecha, fin: Fecha, diaDePago: number): Vencimiento[] {
  const desde = aDate(inicio);
  const hasta = aDate(fin);
  if (hasta <= desde) throw new SolicitudInvalida("La fecha de fin debe ser posterior a la de inicio");
  const dia = desde.getUTCDate();
  const desfase = dia > diaDePago ? 1 : 0;
  const calendario: Vencimiento[] = [];
  for (let k = 0; ; k++) {
    const anio = desde.getUTCFullYear();
    const mes = desde.getUTCMonth() + k;
    const ultimoDia = new Date(Date.UTC(anio, mes + 1, 0)).getUTCDate();
    const comienzo = new Date(Date.UTC(anio, mes, Math.min(dia, ultimoDia)));
    if (comienzo >= hasta) break;
    if (calendario.length === MAXIMO_PERIODOS) {
      throw new SolicitudInvalida(`El contrato no puede tener más de ${MAXIMO_PERIODOS} períodos`);
    }
    const vence = new Date(Date.UTC(anio, mes + desfase, diaDePago));
    const periodo = fechaDe(comienzo).slice(0, 7);
    if (vence > hasta) {
      throw new SolicitudInvalida(
        `El período ${periodo} vencería el ${fechaDe(vence)}, después del fin del contrato; ajuste diaDePago o fin`,
      );
    }
    calendario.push({ periodo, vence: fechaDe(vence) });
  }
  return calendario;
}

/** Generan el contrato el administrador y el arrendador del expediente. */
export function autorizarGeneracion(expediente: Expediente, principal: Principal): void {
  if (esUsuario(principal, "ADMIN")) return;
  if (parteDe(expediente, principal)?.rol === "ARRENDADOR") return;
  throw new Prohibido("Solo el arrendador del expediente o un administrador pueden generar el contrato");
}

/** El arrendador o el arrendatario que llama; los garantes no firman ni piden operaciones on-chain. */
export function rolEnContrato(expediente: Expediente, principal: Principal): RolFirmante | undefined {
  const rol = parteDe(expediente, principal)?.rol;
  return rol === "ARRENDADOR" || rol === "ARRENDATARIO" ? rol : undefined;
}

export function exigirEstado(
  contrato: Contrato,
  estados: readonly EstadoContrato[],
  accion: string,
): ArriendoRegistrado {
  if (!estados.includes(contrato.estado) || !contrato.arriendo) {
    throw new Conflicto(`El contrato está ${contrato.estado}: no se puede ${accion}`);
  }
  return contrato.arriendo;
}

export const EN_CURSO: readonly EstadoContrato[] = ["ACTIVO", "EN_MORA"];

const enVuelo = (operaciones: readonly OperacionContrato[], tipo: TipoOperacion) =>
  operaciones.filter((o) => o.estado === "ENVIADA" && o.parametros.tipo === tipo);

/** Índice del período que debe registrarse ahora: el pendiente on-chain más los pagos ya enviados. */
export function periodoSiguiente(contrato: Contrato, operaciones: readonly OperacionContrato[]): number {
  return (contrato.arriendo?.periodosPagados ?? 0) + enVuelo(operaciones, "REGISTRAR_PAGO").length;
}

/** Deuda que queda por liquidar después de los pagos de multas ya enviados. */
export function deudaDisponible(contrato: Contrato, operaciones: readonly OperacionContrato[]): bigint {
  const enviada = enVuelo(operaciones, "LIQUIDAR_DEUDA").reduce(
    (total, o) => total + (o.parametros.tipo === "LIQUIDAR_DEUDA" ? o.parametros.monto : 0n),
    0n,
  );
  return (contrato.arriendo?.deuda ?? 0n) - enviada;
}

/**
 * Lo que se vuelve a comprobar antes de enviar al oráculo una operación con efecto económico, sea del
 * administrador o una solicitud que acaba de aprobar: el estado pudo cambiar mientras esperaba.
 */
export function validarEnvio(
  contrato: Contrato,
  parametros: ParametrosOperacion,
  operaciones: readonly OperacionContrato[],
  ahora: Date,
): void {
  switch (parametros.tipo) {
    case "REGISTRAR_PAGO": {
      exigirEstado(contrato, EN_CURSO, "registrar pagos");
      const siguiente = periodoSiguiente(contrato, operaciones);
      if (parametros.periodo !== siguiente) {
        const pendiente = contrato.calendario[siguiente]?.periodo ?? "ninguno";
        throw new Conflicto(`Los períodos se registran en orden: el siguiente es ${pendiente}`);
      }
      if (!contrato.calendario[siguiente])
        throw new Conflicto("Todos los períodos del calendario están pagados");
      return;
    }
    case "LIQUIDAR_DEUDA": {
      exigirEstado(contrato, EN_CURSO, "registrar pagos de multas");
      const disponible = deudaDisponible(contrato, operaciones);
      if (parametros.monto > disponible) {
        throw new Conflicto(`El monto supera la deuda por multas vigente (${aMonto(disponible)} USD)`);
      }
      return;
    }
    case "TERMINAR":
      exigirEstado(contrato, EN_CURSO, "terminarlo");
      if (parametros.motivo === "FIN_DE_PLAZO" && ahora.getTime() / 1000 < segundosDe(contrato.fin)) {
        throw new Conflicto(
          `El plazo termina el ${contrato.fin}: todavía no se puede terminar por FIN_DE_PLAZO`,
        );
      }
      return;
    case "ACTIVAR":
      exigirEstado(contrato, ["FIRMADO"], "activarlo");
      return;
    default:
      throw new Error(`${parametros.tipo} no lleva decisión del administrador`);
  }
}

/** Parámetros on-chain que firma el administrador al autorizar la operación (ADR 0016). */
export function parametrosDecision(parametros: ParametrosOperacion): ParametrosDecision {
  switch (parametros.tipo) {
    case "ACTIVAR":
      return { operacion: "ACTIVAR" };
    case "REGISTRAR_PAGO":
      return {
        operacion: "REGISTRAR_PAGO",
        periodo: parametros.periodo,
        pagadoEn: segundosDe(parametros.fechaPago),
      };
    case "LIQUIDAR_DEUDA":
      return { operacion: "LIQUIDAR_DEUDA", monto: parametros.monto };
    case "TERMINAR":
      return { operacion: "TERMINAR", motivo: parametros.motivo };
    default:
      throw new Error(`${parametros.tipo} no lleva decisión del administrador`);
  }
}

/** Desenlace de un `oraculo.operar-arriendo` (mensaje interno `oraculo.resultado-operacion`). */
export type ResultadoOperacion =
  | {
      readonly estado: "EJECUTADA";
      readonly operacionId: string;
      readonly contratoId: string;
      readonly tipo: TipoOperacion;
      readonly ocurridoEn: Date;
      readonly leaseId: string;
      readonly txHash: Hex;
      readonly bloque: number;
      readonly efecto: EfectoOperacion;
      readonly arriendo: {
        readonly estado: EstadoArriendo;
        readonly periodosPagados: number;
        readonly deuda: bigint;
      };
      readonly autorizador?: Hex;
    }
  | {
      readonly estado: "RECHAZADA";
      readonly operacionId: string;
      readonly contratoId: string;
      readonly tipo: TipoOperacion;
      readonly ocurridoEn: Date;
      readonly motivo: string;
      readonly detalle?: string;
      readonly txHash?: Hex;
    };

const EVENTOS: Readonly<Record<TipoOperacion, TipoEvento>> = {
  CREAR: "contrato.validado",
  FIRMAR: "contrato.firmado",
  ACTIVAR: "contrato.activo",
  REGISTRAR_PAGO: "pago.registrado",
  MARCAR_MORA: "contrato.en_mora",
  LIQUIDAR_DEUDA: "pago.registrado",
  TERMINAR: "contrato.terminado",
};

/**
 * Aplica un resultado del oráculo de forma idempotente. Puede repetirse o llegar en desorden: lo ejecutado
 * prevalece sobre un rechazo (refleja la cadena), y el estado del arriendo solo se toma de un bloque igual o
 * posterior al último aplicado. Devuelve `null` si no cambia nada.
 */
export function aplicarResultadoOperacion(
  contrato: Contrato,
  operacion: OperacionContrato,
  resultado: ResultadoOperacion,
): { contrato: Contrato; operacion: OperacionContrato; evento?: TipoEvento } | null {
  const { tipo } = operacion.parametros;
  if (resultado.contratoId !== contrato.id || resultado.tipo !== tipo) return null;
  const { ocurridoEn } = resultado;

  if (resultado.estado === "RECHAZADA") {
    if (operacion.estado !== "ENVIADA") return null;
    const motivo = resultado.detalle ? `${resultado.motivo}: ${resultado.detalle}` : resultado.motivo;
    return {
      operacion: {
        ...operacion,
        estado: "RECHAZADA",
        motivoRechazo: motivo,
        ...(resultado.txHash ? { txHash: resultado.txHash } : {}),
        actualizadaEn: ocurridoEn,
      },
      contrato:
        tipo === "CREAR" && contrato.estado === "BORRADOR"
          ? { ...contrato, motivoRechazo: motivo, actualizadoEn: ocurridoEn }
          : contrato,
    };
  }

  if (operacion.estado !== "ENVIADA" && operacion.estado !== "RECHAZADA") return null;
  const { motivoRechazo: _, ...resto } = operacion;
  const ejecutada: OperacionContrato = {
    ...resto,
    estado: "EJECUTADA",
    txHash: resultado.txHash,
    bloque: resultado.bloque,
    efecto: resultado.efecto,
    ...(resultado.autorizador ? { autorizador: resultado.autorizador } : {}),
    actualizadaEn: ocurridoEn,
  };

  let actualizado: Contrato = contrato;
  if (tipo === "CREAR" && !contrato.arriendo) {
    const { motivoRechazo: __, ...sinRechazo } = contrato;
    actualizado = {
      ...sinRechazo,
      arriendo: {
        leaseId: resultado.leaseId,
        txHash: resultado.txHash,
        registradoEn: ocurridoEn,
        periodosPagados: 0,
        deuda: 0n,
        bloque: -1,
      },
    };
  }
  if (operacion.parametros.tipo === "FIRMAR") {
    const { rol } = operacion.parametros;
    if (!actualizado.firmas.some((f) => f.rol === rol)) {
      const firmante =
        resultado.efecto.firmante ?? (rol === "ARRENDADOR" ? contrato.arrendador : contrato.arrendatario);
      actualizado = {
        ...actualizado,
        firmas: [...actualizado.firmas, { rol, firmante, txHash: resultado.txHash, firmadoEn: ocurridoEn }],
      };
    }
  }
  const arriendo = actualizado.arriendo;
  if (arriendo && resultado.bloque >= arriendo.bloque) {
    actualizado = {
      ...actualizado,
      estado: resultado.arriendo.estado,
      arriendo: {
        ...arriendo,
        periodosPagados: resultado.arriendo.periodosPagados,
        deuda: resultado.arriendo.deuda,
        bloque: resultado.bloque,
      },
    };
  }
  actualizado = { ...actualizado, actualizadoEn: ocurridoEn };

  // La firma solo se notifica cuando completa las dos: el contrato queda FIRMADO.
  const evento = tipo === "FIRMAR" && resultado.arriendo.estado !== "FIRMADO" ? undefined : EVENTOS[tipo];
  return { contrato: actualizado, operacion: ejecutada, ...(evento ? { evento } : {}) };
}

/** Contratos ACTIVO cuyo período pendiente superó el último día de gracia (vigilancia de mora, ADR 0019). */
export function periodoEnMora(contrato: Contrato, ahora: Date): number | undefined {
  if (contrato.estado !== "ACTIVO" || !contrato.arriendo) return undefined;
  const periodo = contrato.arriendo.periodosPagados;
  const vencimiento = contrato.calendario[periodo];
  if (!vencimiento) return undefined;
  // El contrato admite marcar la mora al pasar `vence + gracia`; se espera a que termine ese último día,
  // porque un pago con esa fecha todavía llega a tiempo.
  const limite = segundosDe(vencimiento.vence) + (contrato.diasGracia + 1) * SEGUNDOS_POR_DIA;
  return ahora.getTime() / 1000 >= limite ? periodo : undefined;
}
