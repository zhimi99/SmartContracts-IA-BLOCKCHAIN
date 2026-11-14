import { autorizarVerArchivo } from "../domain/acceso-archivo.js";
import { NoEncontrado } from "../domain/errores.js";
import { actor, type Principal } from "../domain/principal.js";
import type { Dependencias } from "./dependencias.js";
import { contextoArchivo } from "./subir-documento.js";

export interface ArchivoDocumento {
  readonly datos: Uint8Array;
  readonly mime: string;
  readonly nombre: string;
}

const EXTENSION: Readonly<Record<string, string>> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
};

/**
 * Entrega el archivo original de un documento para verlo antes de decidir (ADR 0029). Lo descifra con la clave
 * del expediente, comprueba que su SHA-256 sea el registrado y deja la consulta en la bitácora: ver datos
 * personales en claro también es una operación que se rinde cuentas (LOPDP, art. 47).
 */
export class ObtenerArchivoDocumento {
  constructor(private readonly d: Dependencias) {}

  async ejecutar(principal: Principal, documentoId: string): Promise<ArchivoDocumento> {
    const { uow, almacen, claves, cifrador, huellas, reloj } = this.d;
    const { documento, expediente, motivo } = await uow.ejecutar(async (r) => {
      const documento = await r.documentos.buscar(documentoId);
      const expediente = documento && (await r.expedientes.buscar(documento.expedienteId));
      if (!documento || !expediente) throw new NoEncontrado("El documento no existe");
      const postulacion = await r.postulaciones.buscarPorExpediente(expediente.id);
      const inmueble = postulacion && (await r.inmuebles.buscar(postulacion.inmuebleId));
      const motivo = autorizarVerArchivo(
        { expediente, documento, postulacion: postulacion && inmueble ? { postulacion, inmueble } : null },
        principal,
      );
      return { documento, expediente, motivo };
    });

    const clave = await claves.abrirClaveDeDatos(expediente.claveEnvuelta);
    const datos = cifrador.descifrar(
      clave,
      await almacen.leer(documento.claveAlmacen),
      contextoArchivo(documento.id),
    );
    if (huellas.sha256(datos) !== documento.sha256) {
      throw new Error(`El archivo del documento ${documento.id} no coincide con su SHA-256`);
    }
    await uow.ejecutar((r) =>
      r.bitacora.registrar(
        {
          actor: actor(principal),
          accion: "documento.consultado",
          entidad: `documento:${documento.id}`,
          detalle: { expedienteId: expediente.id, tipo: documento.tipo, motivo },
        },
        reloj.ahora(),
      ),
    );
    return {
      datos,
      mime: documento.mime,
      nombre: `${documento.tipo.toLowerCase()}-${documento.id.slice(0, 8)}.${EXTENSION[documento.mime] ?? "bin"}`,
    };
  }
}
