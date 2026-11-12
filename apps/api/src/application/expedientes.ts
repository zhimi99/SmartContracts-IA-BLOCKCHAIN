import { NoEncontrado, SolicitudInvalida } from "../domain/errores.js";
import {
  alcanceDeListado,
  autorizarAgregarParte,
  autorizarCreacion,
  autorizarLectura,
  validarNuevaParte,
} from "../domain/expediente.js";
import type { EstadoExpediente, Expediente, Parte, RolParte } from "../domain/modelos.js";
import { POLITICA_VIGENTE } from "../domain/politica.js";
import { actor, type Principal } from "../domain/principal.js";
import type { Dependencias } from "./dependencias.js";
import {
  type ExpedienteVista,
  type ParteVista,
  type ResumenExpedienteVista,
  vistaExpediente,
  vistaParte,
  vistaResumenExpediente,
} from "./vistas.js";

export interface DatosDeclarados {
  readonly nombreDeclarado?: string;
  readonly identificacionDeclarada?: string;
}

/** Contexto del cifrado de los datos declarados de una parte (ADR 0018). */
export const contextoParte = (parteId: string) => `parte:${parteId}`;

const codificador = new TextEncoder();

export class CrearExpediente {
  constructor(private readonly d: Dependencias) {}

  /** Un arrendador que crea el expediente queda como su parte ARRENDADOR. */
  async ejecutar(principal: Principal, datos: { externalPropertyId: string }): Promise<ExpedienteVista> {
    autorizarCreacion(principal);
    const ahora = this.d.reloj.ahora();
    const { envuelta } = await this.d.claves.nuevaClaveDeDatos();
    const id = this.d.ids.uuid();
    const partes: Parte[] =
      principal.tipo === "usuario" && principal.rol === "ARRENDADOR"
        ? [
            {
              id: this.d.ids.uuid(),
              expedienteId: id,
              externalUserId: principal.id,
              rol: "ARRENDADOR",
              direccion: this.d.custodia.direccion(principal.id),
              creadoEn: ahora,
            },
          ]
        : [];
    const expediente: Expediente = {
      id,
      externalPropertyId: datos.externalPropertyId,
      estado: "ABIERTO",
      politicaVersion: POLITICA_VIGENTE,
      creadoPor: actor(principal),
      claveEnvuelta: envuelta,
      creadoEn: ahora,
      actualizadoEn: ahora,
      partes,
    };
    await this.d.uow.ejecutar(async (r) => {
      await r.expedientes.crear(expediente);
      await r.bitacora.registrar(
        {
          actor: actor(principal),
          accion: "expediente.creado",
          entidad: `expediente:${id}`,
          detalle: { politicaVersion: POLITICA_VIGENTE, partes: partes.map((p) => p.rol) },
        },
        ahora,
      );
    });
    return vistaExpediente(expediente, []);
  }
}

export class ObtenerExpediente {
  constructor(private readonly d: Dependencias) {}

  async ejecutar(principal: Principal, expedienteId: string): Promise<ExpedienteVista> {
    return this.d.uow.ejecutar(async (r) => {
      const expediente = await r.expedientes.buscar(expedienteId);
      if (!expediente) throw new NoEncontrado("El expediente no existe");
      autorizarLectura(expediente, principal, actor(principal));
      const contrato = await r.contratos.buscarPorExpediente(expedienteId);
      return vistaExpediente(
        expediente,
        await r.documentos.listarPorExpediente(expedienteId),
        contrato?.id ?? null,
      );
    });
  }
}

export interface PaginaExpedientes {
  readonly items: ResumenExpedienteVista[];
  readonly nextCursor: string | null;
}

export interface ConsultaExpedientes {
  readonly estado?: EstadoExpediente;
  readonly externalPropertyId?: string;
  readonly cursor?: string;
  readonly limit: number;
}

/**
 * Bandeja de expedientes: del más reciente al más antiguo, con el mismo alcance que la lectura de un expediente.
 * El cursor es opaco para el cliente: codifica la fecha de creación y el id del último de la página.
 */
export class ListarExpedientes {
  constructor(private readonly d: Dependencias) {}

  async ejecutar(principal: Principal, consulta: ConsultaExpedientes): Promise<PaginaExpedientes> {
    const antesDe = consulta.cursor === undefined ? undefined : leerCursor(consulta.cursor);
    const filas = await this.d.uow.ejecutar((r) =>
      r.expedientes.listar({
        alcance: alcanceDeListado(principal, actor(principal)),
        ...(consulta.estado ? { estado: consulta.estado } : {}),
        ...(consulta.externalPropertyId ? { externalPropertyId: consulta.externalPropertyId } : {}),
        ...(antesDe ? { antesDe } : {}),
        limite: consulta.limit + 1,
      }),
    );
    const pagina = filas.slice(0, consulta.limit);
    const ultimo = pagina.at(-1)?.expediente;
    return {
      items: pagina.map((f) => vistaResumenExpediente(f.expediente, f.documentosPorEstado, f.contratoId)),
      nextCursor: filas.length > consulta.limit && ultimo ? escribirCursor(ultimo) : null,
    };
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Cursor opaco de las listas del más reciente al más antiguo; también lo usan el catálogo y las postulaciones. */
export function escribirCursor(ultimo: { readonly creadoEn: Date; readonly id: string }): string {
  return Buffer.from(`${ultimo.creadoEn.toISOString()}|${ultimo.id}`).toString("base64url");
}

export function leerCursor(cursor: string): { creadoEn: Date; id: string } {
  const [fecha, id, ...resto] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
  const creadoEn = new Date(fecha ?? "");
  if (resto.length > 0 || !id || !UUID.test(id) || Number.isNaN(creadoEn.getTime())) {
    throw new SolicitudInvalida("Cursor inválido");
  }
  return { creadoEn, id };
}

export class AgregarParte {
  constructor(private readonly d: Dependencias) {}

  async ejecutar(
    principal: Principal,
    expedienteId: string,
    datos: { externalUserId: string; rol: RolParte } & DatosDeclarados,
  ): Promise<ParteVista> {
    return this.d.uow.ejecutar(async (r) => {
      const expediente = await r.expedientes.bloquear(expedienteId);
      if (!expediente) throw new NoEncontrado("El expediente no existe");
      autorizarAgregarParte(expediente, principal);
      validarNuevaParte(expediente, datos.externalUserId, datos.rol);

      const ahora = this.d.reloj.ahora();
      const id = this.d.ids.uuid();
      const declarados = await this.cifrarDeclarados(expediente, id, datos);
      const parte: Parte = {
        id,
        expedienteId,
        externalUserId: datos.externalUserId,
        rol: datos.rol,
        direccion: this.d.custodia.direccion(datos.externalUserId),
        ...(declarados ? { datosDeclaradosCifrados: declarados } : {}),
        creadoEn: ahora,
      };
      await r.expedientes.agregarParte(parte);
      await r.bitacora.registrar(
        {
          actor: actor(principal),
          accion: "parte.agregada",
          entidad: `expediente:${expedienteId}`,
          detalle: { parteId: id, rol: datos.rol, datosDeclarados: declarados !== undefined },
        },
        ahora,
      );
      return vistaParte(parte);
    });
  }

  /** Nombre e identificación declarados: el IDP los compara con el documento (regla de coherencia). */
  private async cifrarDeclarados(
    expediente: Expediente,
    parteId: string,
    { nombreDeclarado, identificacionDeclarada }: DatosDeclarados,
  ): Promise<Uint8Array | undefined> {
    if (nombreDeclarado === undefined && identificacionDeclarada === undefined) return undefined;
    const clave = await this.d.claves.abrirClaveDeDatos(expediente.claveEnvuelta);
    const json = JSON.stringify({ nombreDeclarado, identificacionDeclarada });
    return this.d.cifrador.cifrar(clave, codificador.encode(json), contextoParte(parteId));
  }
}
