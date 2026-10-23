import { detectarMime } from "../domain/archivo.js";
import { esVigente } from "../domain/documento.js";
import {
  ArchivoDemasiadoGrande,
  Conflicto,
  NoEncontrado,
  Prohibido,
  TipoDeArchivoNoSoportado,
} from "../domain/errores.js";
import { estadoSegunDocumentos, exigirEnConstruccion, parteDe } from "../domain/expediente.js";
import type { Documento, TipoDocumento } from "../domain/modelos.js";
import { politica } from "../domain/politica.js";
import { actor, type Principal } from "../domain/principal.js";
import type { Dependencias } from "./dependencias.js";
import { type DocumentoVista, vistaDocumento } from "./vistas.js";

/** Contexto del cifrado del archivo: el cifrado de un documento no descifra con el id de otro (ADR 0018). */
export const contextoArchivo = (documentoId: string) => `documento:${documentoId}`;

/**
 * Recibe el documento de una parte, lo guarda cifrado y deja en el outbox su validación. Responde de
 * inmediato: el resultado llega por webhook (202 en el contrato).
 */
export class SubirDocumento {
  constructor(private readonly d: Dependencias) {}

  async ejecutar(
    principal: Principal,
    expedienteId: string,
    datos: { tipo: TipoDocumento; archivo: Uint8Array },
  ): Promise<DocumentoVista> {
    const { almacen, claves, cifrador, huellas, ids, reloj, uow } = this.d;
    const expediente = await uow.ejecutar((r) => r.expedientes.buscar(expedienteId));
    if (!expediente) throw new NoEncontrado("El expediente no existe");
    const parte = parteDe(expediente, principal);
    if (!parte) throw new Prohibido("Solo las partes del expediente suben sus documentos");
    exigirEnConstruccion(expediente);

    const { tamanoMaximo } = politica(expediente.politicaVersion);
    if (datos.archivo.byteLength > tamanoMaximo) {
      throw new ArchivoDemasiadoGrande(`El archivo supera ${tamanoMaximo} bytes`);
    }
    const mime = detectarMime(datos.archivo);
    if (!mime) throw new TipoDeArchivoNoSoportado("Solo se aceptan PDF, JPEG y PNG");

    const ahora = reloj.ahora();
    const id = ids.uuid();
    const sha256 = huellas.sha256(datos.archivo);
    const sal = huellas.sal();
    const claveAlmacen = `expedientes/${expedienteId}/documentos/${id}`;
    const clave = await claves.abrirClaveDeDatos(expediente.claveEnvuelta);
    await almacen.guardar(claveAlmacen, cifrador.cifrar(clave, datos.archivo, contextoArchivo(id)));

    const documento: Documento = {
      id,
      expedienteId,
      parteId: parte.id,
      tipo: datos.tipo,
      estado: "RECIBIDO",
      sha256,
      sal,
      huella: huellas.huella(sha256, sal),
      mime,
      tamano: datos.archivo.byteLength,
      claveAlmacen,
      creadoEn: ahora,
      actualizadoEn: ahora,
    };
    try {
      await uow.ejecutar(async (r) => {
        const bloqueado = await r.expedientes.bloquear(expedienteId);
        if (!bloqueado) throw new NoEncontrado("El expediente no existe");
        exigirEnConstruccion(bloqueado);
        const documentos = await r.documentos.listarPorExpediente(expedienteId);
        if (documentos.some((d) => d.parteId === parte.id && d.tipo === datos.tipo && esVigente(d))) {
          throw new Conflicto(`La parte ya tiene un documento ${datos.tipo} vigente`);
        }
        await r.documentos.crear(documento);
        const estado = estadoSegunDocumentos(bloqueado, [...documentos, documento]);
        if (estado !== bloqueado.estado) await r.expedientes.actualizarEstado(expedienteId, estado, ahora);
        await r.bitacora.registrar(
          {
            actor: actor(principal),
            accion: "documento.recibido",
            entidad: `documento:${id}`,
            detalle: {
              expedienteId,
              tipo: datos.tipo,
              mime,
              tamano: documento.tamano,
              huella: documento.huella,
            },
          },
          ahora,
        );
        await r.bandeja.encolar(
          ids.uuid(),
          { destino: "api.validaciones", trabajo: "validar-documento", datos: { documentoId: id } },
          ahora,
        );
      });
    } catch (error) {
      // Sin fila no hay documento: el archivo cifrado no debe quedar huérfano.
      await almacen.borrar(claveAlmacen).catch(() => undefined);
      throw error;
    }
    return vistaDocumento(documento);
  }
}
