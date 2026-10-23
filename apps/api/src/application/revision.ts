import { decidirRevision } from "../domain/documento.js";
import { Conflicto, NoEncontrado, Prohibido } from "../domain/errores.js";
import type { DecisionHumana, RevisionHumana } from "../domain/modelos.js";
import { actor, esUsuario, type Principal, type Usuario } from "../domain/principal.js";
import type { Dependencias } from "./dependencias.js";
import { emitirEvento, pedirAtestacion, segundos } from "./salida.js";
import { buscarParte, contextoCampos } from "./validar-documento.js";
import { type ValidacionVista, vistaValidacion } from "./vistas.js";

const decodificador = new TextDecoder();

/**
 * Las decisiones del administrador se firman con su cuenta custodiada. Con `exigirMfaAdmin`, solo si inició
 * sesión con un segundo factor (ADR 0018).
 */
export function exigirAdministrador(principal: Principal, exigirMfa: boolean): Usuario {
  if (!esUsuario(principal, "ADMIN")) throw new Prohibido("Solo un administrador puede tomar esta decisión");
  if (exigirMfa && !principal.mfa) {
    throw new Prohibido("La decisión exige una sesión con segundo factor (aal2)");
  }
  return principal;
}

export class ObtenerValidacion {
  constructor(private readonly d: Dependencias) {}

  /** La ven el dueño del documento y el administrador; los campos extraídos se descifran solo para ellos. */
  async ejecutar(principal: Principal, documentoId: string): Promise<ValidacionVista> {
    return this.d.uow.ejecutar(async (r) => {
      const documento = await r.documentos.buscar(documentoId);
      const expediente = documento && (await r.expedientes.buscar(documento.expedienteId));
      if (!documento || !expediente) throw new NoEncontrado("El documento no existe");
      const dueno = buscarParte(expediente, documento).externalUserId;
      if (!esUsuario(principal, "ADMIN") && !(principal.tipo === "usuario" && principal.id === dueno)) {
        throw new Prohibido("Solo el dueño del documento o un administrador ven su validación");
      }
      const validacion = await r.validaciones.ultimaDe(documentoId);
      if (!validacion) throw new NoEncontrado("El documento todavía no tiene validación");
      const clave = await this.d.claves.abrirClaveDeDatos(expediente.claveEnvuelta);
      const campos = this.d.cifrador.descifrar(
        clave,
        validacion.camposCifrados,
        contextoCampos(validacion.id),
      );
      return vistaValidacion(validacion, JSON.parse(decodificador.decode(campos)));
    });
  }
}

/**
 * Decisión del administrador sobre un caso en revisión humana (ADR 0015). Una aprobación se firma con
 * EIP-712 (`DecisionRevision`), atada al digest del resultado del IDP, y el documento pasa a atestarse.
 */
export class DecidirRevision {
  constructor(private readonly d: Dependencias) {}

  async ejecutar(
    principal: Principal,
    validacionId: string,
    datos: { decision: DecisionHumana; motivo: string },
  ): Promise<ValidacionVista> {
    const admin = exigirAdministrador(principal, this.d.opciones.exigirMfaAdmin);
    const { uow, reloj, ids, custodia, firmas } = this.d;
    return uow.ejecutar(async (r) => {
      const validacion = await r.validaciones.buscar(validacionId);
      const documento = validacion && (await r.documentos.buscar(validacion.documentoId));
      if (!validacion || !documento) throw new NoEncontrado("La validación no existe");
      const expediente = await r.expedientes.bloquear(documento.expedienteId);
      if (!expediente) throw new NoEncontrado("La validación no existe");
      const ultima = await r.validaciones.ultimaDe(documento.id);
      if (ultima?.id !== validacionId || validacion.revisionHumana) {
        throw new Conflicto("La validación ya fue decidida o fue reemplazada por otra");
      }
      const actual = (await r.documentos.buscar(documento.id)) ?? documento;
      const ahora = reloj.ahora();
      const decidido = decidirRevision(actual, datos.decision, ahora);

      const motivoHash = firmas.hashMotivo(datos.motivo);
      const decididoEn = segundos(ahora);
      let revision: RevisionHumana = {
        adminId: admin.id,
        decision: datos.decision,
        motivo: datos.motivo,
        motivoHash,
        decididoEn: new Date(decididoEn * 1000),
      };
      await r.documentos.actualizar(decidido);
      if (datos.decision === "APROBADO") {
        const resultadoDigest = firmas.digestResultadoIdp(validacion.mensajeFirmado);
        const firmado = await custodia.firmarDecisionRevision(admin.id, {
          docHash: validacion.mensajeFirmado.docHash,
          resultadoDigest,
          decision: 1,
          motivoHash,
          decididoEn,
        });
        revision = { ...revision, ...firmado };
        const receptor = buscarParte(expediente, decidido).direccion;
        await pedirAtestacion(r, ids, ahora, decidido, receptor, validacion, {
          ...firmado,
          resultadoDigest,
          motivoHash,
          decididoEn,
        });
      } else {
        await emitirEvento(r, ids, ahora, "documento.rechazado", expediente, decidido);
      }
      await r.validaciones.registrarRevision(validacionId, revision);
      await r.bitacora.registrar(
        {
          actor: actor(principal),
          accion: "revision.decidida",
          entidad: `documento:${documento.id}`,
          detalle: {
            validacionId,
            decision: datos.decision,
            motivo: datos.motivo,
            motivoHash,
            ...(revision.firmante ? { firmante: revision.firmante } : {}),
          },
        },
        ahora,
      );
      return vistaValidacion({ ...validacion, revisionHumana: revision });
    });
  }
}
