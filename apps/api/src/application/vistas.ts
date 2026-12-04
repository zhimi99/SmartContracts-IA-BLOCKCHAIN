import { aMonto } from "../domain/contrato.js";
import type {
  Contrato,
  Documento,
  EventoAuditoria,
  Expediente,
  Fecha,
  Hallazgo,
  Hex,
  MotivoTerminacion,
  OperacionContrato,
  Parte,
  RolFirmante,
  Validacion,
  Vencimiento,
} from "../domain/modelos.js";

/** Representaciones de respuesta: siguen `components.schemas` de `openapi.yaml`. */

export interface ParteVista {
  readonly id: string;
  readonly externalUserId: string;
  readonly rol: Parte["rol"];
  readonly direccion: Hex;
}

export interface DocumentoVista {
  readonly id: string;
  readonly parteId: string;
  readonly tipo: Documento["tipo"];
  readonly estado: Documento["estado"];
  readonly sha256: Hex;
  readonly huella: Hex;
  readonly creadoEn: string;
  readonly motivoRechazo?: string;
  readonly atestacion?: {
    readonly easUid: Hex;
    readonly txHash: Hex;
    readonly atestadaEn: string;
    readonly revocada: boolean;
  };
}

export interface ExpedienteVista {
  readonly id: string;
  readonly externalPropertyId: string;
  readonly estado: Expediente["estado"];
  readonly policyVersion: number;
  readonly partes: ParteVista[];
  readonly documentos: DocumentoVista[];
  readonly contratoId: string | null;
}

export interface ResumenExpedienteVista {
  readonly id: string;
  readonly externalPropertyId: string;
  readonly estado: Expediente["estado"];
  readonly policyVersion: number;
  readonly partes: ParteVista[];
  readonly documentos: {
    readonly total: number;
    readonly porEstado: Readonly<Partial<Record<Documento["estado"], number>>>;
  };
  readonly contratoId: string | null;
  readonly creadoEn: string;
  readonly actualizadoEn: string;
}

export interface ValidacionVista {
  readonly id: string;
  readonly documentoId: string;
  readonly decision: Validacion["decision"];
  readonly score: number;
  readonly hallazgos: readonly Hallazgo[];
  readonly camposExtraidos?: Readonly<Record<string, string | null>>;
  readonly modelVersion: string;
  readonly revisionHumana: { decision: string; motivo: string; adminId: string } | null;
}

export interface DineroVista {
  readonly monto: string;
  readonly moneda: "USD";
}

export interface SolicitudVista {
  readonly id: string;
  readonly tipo: "PAGO" | "PAGO_MULTA" | "TERMINACION";
  readonly solicitadaEn: string;
  readonly periodo?: string;
  readonly monto?: DineroVista;
  readonly fechaPago?: Fecha;
  readonly motivo?: MotivoTerminacion;
}

export interface ContratoVista {
  readonly id: string;
  readonly expedienteId: string;
  readonly estado: Contrato["estado"];
  readonly canonMensual: DineroVista;
  readonly deposito: DineroVista;
  readonly inicio: Fecha;
  readonly fin: Fecha;
  readonly diaDePago: number;
  readonly politicaVersion: number;
  readonly calendario: readonly Vencimiento[];
  /** Si el módulo acepta pagos, mora y multas de este contrato (ADR 0030). */
  readonly pagosHabilitados: boolean;
  readonly motivoRechazo?: string;
  readonly onChain: {
    readonly leaseAddress?: Hex;
    readonly tokenId: string;
    readonly periodosPagados: number;
    readonly deuda: DineroVista;
    readonly txHash: Hex;
    readonly explorerUrl?: string;
  } | null;
  readonly firmas: { readonly rol: RolFirmante; readonly firmadoEn: string; readonly txHash: Hex }[];
  readonly solicitudesPendientes: SolicitudVista[];
}

export interface PagoVista {
  readonly id: string;
  readonly periodo: string;
  readonly vence: Fecha;
  readonly fechaPago: Fecha;
  readonly monto: DineroVista;
  readonly multa?: DineroVista;
  readonly estado: "PENDIENTE_APROBACION" | "PENDIENTE_ONCHAIN" | "REGISTRADO" | "RECHAZADO";
  readonly txHash: Hex | null;
  readonly motivoRechazo?: string;
}

/** Datos del despliegue que completan la vista on-chain del contrato. */
export interface ContextoCadena {
  readonly leaseManager?: Hex;
  /** Módulo de pagos encendido (ADR 0030). */
  readonly pagosHabilitados: boolean;
  /** Explorador de bloques (Blockscout): `<url>/tx/<hash>`. */
  readonly exploradorUrl?: string;
}

export interface EventoAuditoriaVista {
  readonly id: string;
  readonly actor: string;
  readonly accion: string;
  readonly entidad: string;
  readonly ocurridoEn: string;
  readonly hash: Hex;
  readonly prevHash: Hex | null;
}

export function vistaParte(parte: Parte): ParteVista {
  return { id: parte.id, externalUserId: parte.externalUserId, rol: parte.rol, direccion: parte.direccion };
}

export function vistaDocumento(documento: Documento): DocumentoVista {
  const { atestacion } = documento;
  return {
    id: documento.id,
    parteId: documento.parteId,
    tipo: documento.tipo,
    estado: documento.estado,
    sha256: documento.sha256,
    huella: documento.huella,
    creadoEn: documento.creadoEn.toISOString(),
    ...(documento.motivoRechazo ? { motivoRechazo: documento.motivoRechazo } : {}),
    ...(atestacion
      ? {
          atestacion: {
            easUid: atestacion.easUid,
            txHash: atestacion.txHash,
            atestadaEn: atestacion.atestadaEn.toISOString(),
            revocada: atestacion.revocadaEn !== undefined,
          },
        }
      : {}),
  };
}

export function vistaExpediente(
  expediente: Expediente,
  documentos: readonly Documento[],
  contratoId: string | null = null,
): ExpedienteVista {
  return {
    id: expediente.id,
    externalPropertyId: expediente.externalPropertyId,
    estado: expediente.estado,
    policyVersion: expediente.politicaVersion,
    partes: expediente.partes.map(vistaParte),
    documentos: documentos.map(vistaDocumento),
    contratoId,
  };
}

/** Fila de la bandeja de expedientes: sin los documentos, solo cuántos hay en cada estado. */
export function vistaResumenExpediente(
  expediente: Expediente,
  porEstado: Readonly<Partial<Record<Documento["estado"], number>>>,
  contratoId: string | null,
): ResumenExpedienteVista {
  return {
    id: expediente.id,
    externalPropertyId: expediente.externalPropertyId,
    estado: expediente.estado,
    policyVersion: expediente.politicaVersion,
    partes: expediente.partes.map(vistaParte),
    documentos: { total: Object.values(porEstado).reduce((a, n) => a + (n ?? 0), 0), porEstado },
    contratoId,
    creadoEn: expediente.creadoEn.toISOString(),
    actualizadoEn: expediente.actualizadoEn.toISOString(),
  };
}

export const dinero = (centavos: bigint): DineroVista => ({ monto: aMonto(centavos), moneda: "USD" });

/** El contrato con su estado on-chain y las solicitudes de las partes que esperan decisión. */
export function vistaContrato(
  contrato: Contrato,
  operaciones: readonly OperacionContrato[],
  cadena: ContextoCadena,
): ContratoVista {
  const { arriendo } = contrato;
  return {
    id: contrato.id,
    expedienteId: contrato.expedienteId,
    estado: contrato.estado,
    canonMensual: dinero(contrato.canon),
    deposito: dinero(contrato.deposito),
    inicio: contrato.inicio,
    fin: contrato.fin,
    diaDePago: contrato.diaDePago,
    politicaVersion: contrato.politicaVersion,
    calendario: contrato.calendario,
    pagosHabilitados: cadena.pagosHabilitados,
    ...(contrato.motivoRechazo ? { motivoRechazo: contrato.motivoRechazo } : {}),
    onChain: arriendo
      ? {
          ...(cadena.leaseManager ? { leaseAddress: cadena.leaseManager } : {}),
          tokenId: arriendo.leaseId,
          periodosPagados: arriendo.periodosPagados,
          deuda: dinero(arriendo.deuda),
          txHash: arriendo.txHash,
          ...(cadena.exploradorUrl
            ? { explorerUrl: `${cadena.exploradorUrl.replace(/\/+$/, "")}/tx/${arriendo.txHash}` }
            : {}),
        }
      : null,
    firmas: contrato.firmas.map((f) => ({
      rol: f.rol,
      firmadoEn: f.firmadoEn.toISOString(),
      txHash: f.txHash,
    })),
    solicitudesPendientes: operaciones
      .filter((o) => o.estado === "PENDIENTE_APROBACION")
      .map((o) => vistaSolicitud(contrato, o)),
  };
}

function vistaSolicitud(contrato: Contrato, o: OperacionContrato): SolicitudVista {
  const base = { id: o.id, solicitadaEn: o.creadaEn.toISOString() };
  const p = o.parametros;
  switch (p.tipo) {
    case "REGISTRAR_PAGO":
      return {
        ...base,
        tipo: "PAGO",
        periodo: contrato.calendario[p.periodo]?.periodo ?? String(p.periodo),
        monto: dinero(p.monto),
        fechaPago: p.fechaPago,
      };
    case "LIQUIDAR_DEUDA":
      return { ...base, tipo: "PAGO_MULTA", monto: dinero(p.monto), fechaPago: p.fechaPago };
    case "TERMINAR":
      return { ...base, tipo: "TERMINACION", motivo: p.motivo };
    default:
      throw new Error(`${p.tipo} no se solicita a un administrador`);
  }
}

const ESTADO_PAGO: Readonly<Record<OperacionContrato["estado"], PagoVista["estado"]>> = {
  PENDIENTE_APROBACION: "PENDIENTE_APROBACION",
  ENVIADA: "PENDIENTE_ONCHAIN",
  EJECUTADA: "REGISTRADO",
  RECHAZADA: "RECHAZADO",
};

/** Un pago mensual es la operación REGISTRAR_PAGO: el id del pago es el de la operación (ADR 0019). */
export function vistaPago(contrato: Contrato, o: OperacionContrato): PagoVista {
  const p = o.parametros;
  if (p.tipo !== "REGISTRAR_PAGO") throw new Error(`La operación ${o.id} no es un pago mensual`);
  const vencimiento = contrato.calendario[p.periodo];
  return {
    id: o.id,
    periodo: vencimiento?.periodo ?? String(p.periodo),
    vence: vencimiento?.vence ?? contrato.fin,
    fechaPago: p.fechaPago,
    monto: dinero(p.monto),
    ...(o.efecto?.multa !== undefined ? { multa: dinero(o.efecto.multa) } : {}),
    estado: ESTADO_PAGO[o.estado],
    txHash: o.estado === "EJECUTADA" ? (o.txHash ?? null) : null,
    ...(o.motivoRechazo ? { motivoRechazo: o.motivoRechazo } : {}),
  };
}

export function vistaValidacion(
  validacion: Validacion,
  camposExtraidos?: Readonly<Record<string, string | null>>,
): ValidacionVista {
  const { revisionHumana: revision } = validacion;
  return {
    id: validacion.id,
    documentoId: validacion.documentoId,
    decision: validacion.decision,
    score: validacion.score,
    hallazgos: validacion.hallazgos,
    ...(camposExtraidos ? { camposExtraidos } : {}),
    modelVersion: validacion.modelVersion,
    revisionHumana: revision
      ? { decision: revision.decision, motivo: revision.motivo, adminId: revision.adminId }
      : null,
  };
}

export function vistaEventoAuditoria(evento: EventoAuditoria): EventoAuditoriaVista {
  return {
    id: evento.id,
    actor: evento.actor,
    accion: evento.accion,
    entidad: evento.entidad,
    ocurridoEn: evento.ocurridoEn.toISOString(),
    hash: evento.hash,
    prevHash: evento.prevHash,
  };
}
