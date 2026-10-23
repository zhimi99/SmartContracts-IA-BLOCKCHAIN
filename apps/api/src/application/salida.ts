import { segundosDe } from "../domain/contrato.js";
import type {
  Contrato,
  Documento,
  Expediente,
  Hex,
  OperacionContrato,
  ParametrosOperacion,
  TipoEvento,
  Validacion,
} from "../domain/modelos.js";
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
  contrato?: Contrato,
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
          ...(contrato ? { contratoId: contrato.id } : {}),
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

/** Campos de `DecisionArriendo` firmados por el administrador que viajan con la operación. */
export interface DecisionArriendoFirmada extends Firmado {
  readonly leaseId: string;
  readonly parametrosHash: Hex;
  readonly motivoHash: Hex;
  readonly decididoEn: number;
}

/**
 * `oraculo.operar-arriendo` (ADR 0016): el `operacionId` es el id de la operación, así cada reintento llega
 * con la misma clave de idempotencia. FIRMAR lleva la `LeaseSignature` de la parte.
 */
export async function pedirOperacion(
  r: Repositorios,
  ids: GeneradorIds,
  ahora: Date,
  contrato: Contrato,
  operacion: OperacionContrato,
  firmas: { readonly parte?: Firmado; readonly decision?: DecisionArriendoFirmada } = {},
): Promise<void> {
  const id = ids.uuid();
  const { decision } = firmas;
  await r.bandeja.encolar(
    id,
    {
      destino: "oraculo.atestaciones",
      trabajo: "operar-arriendo",
      datos: {
        id,
        operacionId: operacion.id,
        contratoId: contrato.id,
        operacion: operacion.parametros.tipo,
        parametros: parametrosOraculo(contrato, operacion.parametros, firmas.parte),
        ...(decision
          ? {
              decisionAdministrador: {
                leaseId: decision.leaseId,
                parametrosHash: decision.parametrosHash,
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

/** Los parámetros on-chain de cada operación: montos en centavos como texto y fechas en segundos Unix. */
function parametrosOraculo(
  contrato: Contrato,
  parametros: ParametrosOperacion,
  parte?: Firmado,
): Record<string, unknown> {
  switch (parametros.tipo) {
    case "CREAR":
      return {
        terminos: {
          arrendador: contrato.arrendador,
          arrendatario: contrato.arrendatario,
          canon: contrato.canon.toString(),
          deposito: contrato.deposito.toString(),
          inicio: segundosDe(contrato.inicio),
          fin: segundosDe(contrato.fin),
          periodos: contrato.calendario.length,
          diasGracia: contrato.diasGracia,
          multaBps: contrato.multaBps,
          versionPolitica: contrato.politicaVersion,
        },
        atestaciones: [...contrato.atestaciones],
        calendario: contrato.calendario.map((v) => segundosDe(v.vence)),
      };
    case "FIRMAR":
      if (!parte) throw new Error("FIRMAR requiere la firma de la parte");
      return { firma: parte.firma, firmante: parte.firmante };
    case "ACTIVAR":
      return {};
    case "REGISTRAR_PAGO":
      return { periodo: parametros.periodo, pagadoEn: segundosDe(parametros.fechaPago) };
    case "MARCAR_MORA":
      return { periodo: parametros.periodo };
    case "LIQUIDAR_DEUDA":
      return { monto: parametros.monto.toString() };
    case "TERMINAR":
      return { motivo: parametros.motivo };
  }
}

/** Segundos Unix, como en los mensajes EIP-712. */
export function segundos(fecha: Date): number {
  return Math.floor(fecha.getTime() / 1000);
}
