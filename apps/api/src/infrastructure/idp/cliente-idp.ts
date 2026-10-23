import { DocumentoNoProcesable } from "../../domain/errores.js";
import type { DecisionIa, Hallazgo, Hex, MensajeResultadoIdp } from "../../domain/modelos.js";
import type { MotorIdp, ResultadoIdp, SolicitudIdp } from "../../domain/puertos.js";

/** Respuesta de `POST /v1/validaciones` del IDP (`services/idp/src/idp/api/esquemas.py`). */
interface RespuestaIdp {
  decision: DecisionIa;
  score: number;
  hallazgos: Hallazgo[];
  camposExtraidos: Record<string, string | null>;
  modelVersion: string;
  docHash: Hex;
  emitidoEn: string;
  firma: Hex;
  firmante: Hex;
  mensajeFirmado: MensajeResultadoIdp;
}

const NO_PROCESABLE = new Set([413, 415, 422]);
const BYTES32 = /^0x[0-9a-fA-F]{64}$/;

/**
 * Cliente HTTP del motor IDP en la red privada, con su token de servicio. Un 413, 415 o 422 es definitivo
 * (`DocumentoNoProcesable`); un 5xx o un corte de red es transitorio y la cola reintenta.
 */
export class ClienteIdp implements MotorIdp {
  constructor(
    private readonly url: string,
    private readonly token: string,
    private readonly esperaMs = 120_000,
    private readonly http: typeof fetch = fetch,
  ) {}

  async validar(solicitud: SolicitudIdp): Promise<ResultadoIdp> {
    const formulario = new FormData();
    formulario.set("tipo", solicitud.tipo);
    formulario.set("sal", solicitud.sal);
    if (solicitud.nombreDeclarado) formulario.set("nombreDeclarado", solicitud.nombreDeclarado);
    if (solicitud.identificacionDeclarada) {
      formulario.set("identificacionDeclarada", solicitud.identificacionDeclarada);
    }
    formulario.set(
      "archivo",
      new Blob([new Uint8Array(solicitud.archivo)], { type: solicitud.mime }),
      "documento",
    );

    const respuesta = await this.http(`${this.url.replace(/\/$/, "")}/v1/validaciones`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.token}` },
      body: formulario,
      signal: AbortSignal.timeout(this.esperaMs),
    });
    if (NO_PROCESABLE.has(respuesta.status)) {
      throw new DocumentoNoProcesable(await detalle(respuesta));
    }
    if (!respuesta.ok) throw new Error(`El IDP respondió ${respuesta.status}: ${await detalle(respuesta)}`);
    return convertir((await respuesta.json()) as RespuestaIdp);
  }
}

/** Comprueba lo que la API firma o reenvía al oráculo; el resto del contenido es del IDP. */
function convertir(r: RespuestaIdp): ResultadoIdp {
  const m = r.mensajeFirmado;
  if (!m || !BYTES32.test(r.docHash) || !BYTES32.test(m.docHash) || !/^0x[0-9a-fA-F]{130}$/.test(r.firma)) {
    throw new Error("Respuesta del IDP sin el resultado firmado");
  }
  return {
    decision: r.decision,
    score: r.score,
    hallazgos: r.hallazgos.map((h) => ({
      campo: h.campo,
      severidad: h.severidad,
      mensaje: h.mensaje,
      ...(typeof h.confianza === "number" ? { confianza: h.confianza } : {}),
    })),
    camposExtraidos: r.camposExtraidos,
    modelVersion: r.modelVersion,
    docHash: r.docHash.toLowerCase() as Hex,
    emitidoEn: new Date(r.emitidoEn),
    firma: r.firma,
    firmante: r.firmante,
    mensajeFirmado: {
      docHash: m.docHash.toLowerCase() as Hex,
      tipo: m.tipo,
      score: m.score,
      modelVersion: m.modelVersion.toLowerCase() as Hex,
      decision: m.decision,
      emitidoEn: m.emitidoEn,
    },
  };
}

async function detalle(respuesta: Response): Promise<string> {
  const texto = await respuesta.text().catch(() => "");
  try {
    return (JSON.parse(texto) as { detail?: string }).detail ?? texto;
  } catch {
    return texto;
  }
}
