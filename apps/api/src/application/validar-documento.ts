import {
  iniciarValidacion,
  puedeValidarse,
  rechazarSinValidacion,
  registrarDecisionIa,
} from "../domain/documento.js";
import { DocumentoNoProcesable } from "../domain/errores.js";
import type { Documento, Expediente, Parte, Validacion } from "../domain/modelos.js";
import type { Repositorios, ResultadoIdp } from "../domain/puertos.js";
import type { Dependencias } from "./dependencias.js";
import { contextoParte, type DatosDeclarados } from "./expedientes.js";
import { emitirEvento, pedirAtestacion } from "./salida.js";
import { contextoArchivo } from "./subir-documento.js";

/** Contexto del cifrado de los campos extraídos de una validación. */
export const contextoCampos = (validacionId: string) => `validacion:${validacionId}`;

const ACTOR = "sistema:idp";
const decodificador = new TextDecoder();
const codificador = new TextEncoder();

/**
 * Trabajo `validar-documento`: envía el documento al IDP con su sal, guarda el resultado firmado y, si el IDP
 * lo aprueba, pide la atestación al oráculo. Es idempotente: un documento ya validado se omite.
 */
export class ValidarDocumento {
  constructor(private readonly d: Dependencias) {}

  async ejecutar(documentoId: string): Promise<Documento["estado"] | "OMITIDO"> {
    const { uow, reloj, idp } = this.d;
    // Con el mismo bloqueo que `rechazar` y `registrar`: sin él, un rechazo concurrente (la cola agotó los
    // reintentos de otro trabajo) se pisaría con PROCESANDO después de emitir su webhook.
    const previo = await uow.ejecutar(async (r) => {
      const contexto = await this.bloquear(r, documentoId);
      if (!contexto || !puedeValidarse(contexto.documento)) return null;
      const { documento, expediente } = contexto;
      const enCurso = iniciarValidacion(documento, reloj.ahora());
      await r.documentos.actualizar(enCurso);
      return { documento: enCurso, expediente };
    });
    if (!previo) return "OMITIDO";

    const { documento, expediente } = previo;
    const parte = buscarParte(expediente, documento);
    const clave = await this.d.claves.abrirClaveDeDatos(expediente.claveEnvuelta);
    const archivo = this.d.cifrador.descifrar(
      clave,
      await this.d.almacen.leer(documento.claveAlmacen),
      contextoArchivo(documento.id),
    );

    let resultado: ResultadoIdp;
    try {
      resultado = await idp.validar({
        tipo: documento.tipo,
        archivo,
        mime: documento.mime,
        sal: documento.sal,
        ...this.declarados(clave, parte),
      });
    } catch (error) {
      if (!(error instanceof DocumentoNoProcesable)) throw error;
      return this.rechazar(documentoId, `El motor IA no pudo procesar el documento: ${error.message}`);
    }
    if (resultado.docHash.toLowerCase() !== documento.huella.toLowerCase()) {
      return this.rechazar(documentoId, "El motor IA firmó otra huella del documento");
    }
    return this.registrar(documentoId, resultado, clave);
  }

  /** La cola agotó los reintentos (el IDP no responde): la parte recibe un rechazo y puede volver a subirlo. */
  async agotado(documentoId: string, causa: string): Promise<void> {
    await this.rechazar(documentoId, `Validación no disponible: ${causa}`);
  }

  private async registrar(
    documentoId: string,
    resultado: ResultadoIdp,
    clave: Uint8Array,
  ): Promise<Documento["estado"] | "OMITIDO"> {
    const { uow, reloj, ids, cifrador } = this.d;
    return uow.ejecutar(async (r) => {
      const contexto = await this.bloquear(r, documentoId);
      if (contexto?.documento.estado !== "PROCESANDO") return "OMITIDO";
      const { expediente, documento } = contexto;
      const ahora = reloj.ahora();
      const id = ids.uuid();
      const validacion: Validacion = {
        id,
        documentoId,
        decision: resultado.decision,
        score: resultado.score,
        hallazgos: resultado.hallazgos,
        camposCifrados: cifrador.cifrar(
          clave,
          codificador.encode(JSON.stringify(resultado.camposExtraidos)),
          contextoCampos(id),
        ),
        modelVersion: resultado.modelVersion,
        emitidoEn: resultado.emitidoEn,
        firma: resultado.firma,
        firmante: resultado.firmante,
        mensajeFirmado: resultado.mensajeFirmado,
        creadaEn: ahora,
      };
      const validado = registrarDecisionIa(documento, resultado.decision, ahora);
      await r.validaciones.crear(validacion);
      await r.documentos.actualizar(validado);
      await r.bitacora.registrar(
        {
          actor: ACTOR,
          accion: "documento.validado_por_ia",
          entidad: `documento:${documentoId}`,
          detalle: {
            validacionId: id,
            decision: resultado.decision,
            score: resultado.score,
            modelVersion: resultado.modelVersion,
            firmante: resultado.firmante,
          },
        },
        ahora,
      );
      if (resultado.decision === "APROBADO") {
        const parte = buscarParte(expediente, documento);
        await pedirAtestacion(r, ids, ahora, validado, parte.direccion, validacion);
      } else {
        const evento =
          resultado.decision === "RECHAZADO" ? "documento.rechazado" : "documento.requiere_revision";
        await emitirEvento(r, ids, ahora, evento, expediente, validado);
      }
      return validado.estado;
    });
  }

  private async rechazar(documentoId: string, motivo: string): Promise<Documento["estado"] | "OMITIDO"> {
    const { uow, reloj, ids } = this.d;
    return uow.ejecutar(async (r) => {
      const contexto = await this.bloquear(r, documentoId);
      if (!contexto || !puedeValidarse(contexto.documento)) return "OMITIDO";
      const ahora = reloj.ahora();
      const rechazado = rechazarSinValidacion(contexto.documento, motivo, ahora);
      await r.documentos.actualizar(rechazado);
      await r.bitacora.registrar(
        {
          actor: ACTOR,
          accion: "documento.rechazado",
          entidad: `documento:${documentoId}`,
          detalle: { motivo },
        },
        ahora,
      );
      await emitirEvento(r, ids, ahora, "documento.rechazado", contexto.expediente, rechazado);
      return rechazado.estado;
    });
  }

  /** Bloquea el expediente antes de releer el documento: serializa con los resultados del oráculo. */
  private async bloquear(
    r: Repositorios,
    documentoId: string,
  ): Promise<{ expediente: Expediente; documento: Documento } | null> {
    const documento = await r.documentos.buscar(documentoId);
    if (!documento) return null;
    const expediente = await r.expedientes.bloquear(documento.expedienteId);
    const actual = await r.documentos.buscar(documentoId);
    return expediente && actual ? { expediente, documento: actual } : null;
  }

  private declarados(clave: Uint8Array, parte: Parte): DatosDeclarados {
    if (!parte.datosDeclaradosCifrados) return {};
    const json = this.d.cifrador.descifrar(clave, parte.datosDeclaradosCifrados, contextoParte(parte.id));
    const { nombreDeclarado, identificacionDeclarada } = JSON.parse(
      decodificador.decode(json),
    ) as DatosDeclarados;
    return {
      ...(nombreDeclarado ? { nombreDeclarado } : {}),
      ...(identificacionDeclarada ? { identificacionDeclarada } : {}),
    };
  }
}

export function buscarParte(expediente: Expediente, documento: Documento): Parte {
  const parte = expediente.partes.find((p) => p.id === documento.parteId);
  if (!parte) throw new Error(`El documento ${documento.id} no pertenece a una parte del expediente`);
  return parte;
}
