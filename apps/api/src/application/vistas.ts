import type {
  Documento,
  EventoAuditoria,
  Expediente,
  Hallazgo,
  Hex,
  Parte,
  Validacion,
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
  readonly contratoId: null;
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

export function vistaExpediente(expediente: Expediente, documentos: readonly Documento[]): ExpedienteVista {
  return {
    id: expediente.id,
    externalPropertyId: expediente.externalPropertyId,
    estado: expediente.estado,
    policyVersion: expediente.politicaVersion,
    partes: expediente.partes.map(vistaParte),
    documentos: documentos.map(vistaDocumento),
    contratoId: null,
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
