import { exigirRevocable } from "../domain/documento.js";
import { Conflicto, NoEncontrado } from "../domain/errores.js";
import type { Revocacion } from "../domain/modelos.js";
import { actor, type Principal } from "../domain/principal.js";
import type { Dependencias } from "./dependencias.js";
import { exigirAdministrador } from "./revision.js";
import { pedirRevocacion, segundos } from "./salida.js";
import { type DocumentoVista, vistaDocumento } from "./vistas.js";

/**
 * Pide al oráculo revocar la atestación de un documento (ADR 0015). El administrador firma
 * `RevocacionAtestacion` con su cuenta custodiada; el motivo queda en la bitácora y on-chain solo su hash.
 * El documento sigue ATESTADO hasta que el oráculo confirme (webhook `documento.revocado`).
 */
export class RevocarAtestacion {
  constructor(private readonly d: Dependencias) {}

  async ejecutar(
    principal: Principal,
    documentoId: string,
    datos: { motivo: string },
  ): Promise<DocumentoVista> {
    const admin = exigirAdministrador(principal, this.d.opciones.exigirMfaAdmin);
    const { uow, reloj, ids, custodia, firmas } = this.d;
    return uow.ejecutar(async (r) => {
      const encontrado = await r.documentos.buscar(documentoId);
      if (!encontrado || !(await r.expedientes.bloquear(encontrado.expedienteId))) {
        throw new NoEncontrado("El documento no existe");
      }
      const documento = (await r.documentos.buscar(documentoId)) ?? encontrado;
      const atestacion = exigirRevocable(documento);
      if (await r.revocaciones.enCurso(documentoId)) {
        throw new Conflicto("Ya hay una revocación en curso para este documento");
      }

      const ahora = reloj.ahora();
      const motivoHash = firmas.hashMotivo(datos.motivo);
      const decididoEn = segundos(ahora);
      const firmado = await custodia.firmarRevocacion(admin.id, {
        easUid: atestacion.easUid,
        docHash: documento.huella,
        motivoHash,
        decididoEn,
      });
      const revocacion: Revocacion = {
        id: ids.uuid(),
        documentoId,
        estado: "SOLICITADA",
        motivo: datos.motivo,
        motivoHash,
        solicitadaPor: admin.id,
        decididoEn: new Date(decididoEn * 1000),
        ...firmado,
        creadaEn: ahora,
        actualizadaEn: ahora,
      };
      await r.revocaciones.crear(revocacion);
      await pedirRevocacion(r, ids, ahora, documento, {
        ...firmado,
        easUid: atestacion.easUid,
        motivoHash,
        decididoEn,
      });
      await r.bitacora.registrar(
        {
          actor: actor(principal),
          accion: "revocacion.solicitada",
          entidad: `documento:${documentoId}`,
          detalle: {
            revocacionId: revocacion.id,
            easUid: atestacion.easUid,
            motivo: datos.motivo,
            motivoHash,
          },
        },
        ahora,
      );
      return vistaDocumento(documento);
    });
  }
}
