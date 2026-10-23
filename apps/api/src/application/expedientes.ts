import { NoEncontrado } from "../domain/errores.js";
import {
  autorizarAgregarParte,
  autorizarCreacion,
  autorizarLectura,
  validarNuevaParte,
} from "../domain/expediente.js";
import type { Expediente, Parte, RolParte } from "../domain/modelos.js";
import { POLITICA_VIGENTE } from "../domain/politica.js";
import { actor, type Principal } from "../domain/principal.js";
import type { Dependencias } from "./dependencias.js";
import { type ExpedienteVista, type ParteVista, vistaExpediente, vistaParte } from "./vistas.js";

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
