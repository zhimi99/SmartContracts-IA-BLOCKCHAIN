import type { Documento, Expediente, Hex, TipoEvento, Validacion } from "../domain/modelos.js";
import type { Firmado, GeneradorIds, Repositorios } from "../domain/puertos.js";

/** Mensajes que un caso de uso deja en el outbox, dentro de su transacción (ADR 0017). */

/** Evento de dominio para los webhooks: solo ids, nunca datos personales. */
export async function emitirEvento(
  r: Repositorios,
  ids: GeneradorIds,
  ahora: Date,
  tipo: TipoEvento,
  expediente: Expediente,
  documento?: Documento,
): Promise<void> {
  const id = ids.uuid();
  await r.bandeja.encolar(
    id,
    {
      destino: "api.eventos",
      trabajo: "evento-dominio",
      datos: {
        id,
        type: tipo,
        occurredAt: ahora.toISOString(),
        data: {
          expedienteId: expediente.id,
          externalPropertyId: expediente.externalPropertyId,
          ...(documento ? { documentoId: documento.id } : {}),
        },
      },
    },
    ahora,
  );
}

export interface DecisionAdministrador extends Firmado {
  readonly resultadoDigest: Hex;
  readonly motivoHash: Hex;
  readonly decididoEn: number;
}

/** `oraculo.atestar-documento`: el resultado del IDP tal como lo firmó, y la decisión si hubo revisión. */
export async function pedirAtestacion(
  r: Repositorios,
  ids: GeneradorIds,
  ahora: Date,
  documento: Documento,
  receptor: Hex,
  validacion: Validacion,
  decision?: DecisionAdministrador,
): Promise<void> {
  const id = ids.uuid();
  await r.bandeja.encolar(
    id,
    {
      destino: "oraculo.atestaciones",
      trabajo: "atestar-documento",
      datos: {
        id,
        documentoId: documento.id,
        receptor,
        resultado: { ...validacion.mensajeFirmado },
        firma: validacion.firma,
        firmante: validacion.firmante,
        ...(decision
          ? {
              decisionAdministrador: {
                docHash: validacion.mensajeFirmado.docHash,
                resultadoDigest: decision.resultadoDigest,
                decision: 1,
                motivoHash: decision.motivoHash,
                decididoEn: decision.decididoEn,
                firma: decision.firma,
                firmante: decision.firmante,
              },
            }
          : {}),
      },
    },
    ahora,
  );
}

export interface RevocacionFirmada extends Firmado {
  readonly easUid: Hex;
  readonly motivoHash: Hex;
  readonly decididoEn: number;
}

/** `oraculo.revocar-atestacion`, con la `RevocacionAtestacion` firmada por el administrador. */
export async function pedirRevocacion(
  r: Repositorios,
  ids: GeneradorIds,
  ahora: Date,
  documento: Documento,
  revocacion: RevocacionFirmada,
): Promise<void> {
  const id = ids.uuid();
  await r.bandeja.encolar(
    id,
    {
      destino: "oraculo.atestaciones",
      trabajo: "revocar-atestacion",
      datos: {
        id,
        documentoId: documento.id,
        easUid: revocacion.easUid,
        docHash: documento.huella,
        motivoHash: revocacion.motivoHash,
        decididoEn: revocacion.decididoEn,
        firma: revocacion.firma,
        firmante: revocacion.firmante,
      },
    },
    ahora,
  );
}

/** Segundos Unix, como en los mensajes EIP-712. */
export function segundos(fecha: Date): number {
  return Math.floor(fecha.getTime() / 1000);
}
