import {
  alcanceDeCatalogo,
  autorizarLecturaInmueble,
  autorizarPublicacion,
  esArrendadorDe,
  estaViva,
  validarCambioDeEstado,
  validarPublicacion,
} from "../domain/catalogo.js";
import { aCentavos, aMonto } from "../domain/contrato.js";
import { NoEncontrado } from "../domain/errores.js";
import type { CalidadArrendador, EstadoInmueble, Fecha, Inmueble, TipoInmueble } from "../domain/modelos.js";
import { actor, esUsuario, type Principal } from "../domain/principal.js";
import type { ConteoPostulaciones, Repositorios } from "../domain/puertos.js";
import type { Dependencias } from "./dependencias.js";
import { escribirCursor, leerCursor } from "./expedientes.js";
import type { DineroVista } from "./vistas.js";

/** Catálogo de inmuebles (ADR 0028): los arrendadores publican y los arrendatarios navegan. */

export interface PublicacionInmueble {
  readonly calidad: CalidadArrendador;
  readonly anunciante?: string;
  readonly titulo: string;
  readonly descripcion: string;
  readonly tipo: TipoInmueble;
  readonly sector: string;
  readonly ciudad: string;
  readonly canonMensual: DineroVista;
  readonly deposito: DineroVista;
  readonly habitaciones: number;
  readonly banos: number;
  readonly areaM2: number;
  readonly capacidad: number;
  readonly amoblado: boolean;
  readonly admiteMascotas: boolean;
  readonly disponibleDesde: Fecha;
}

export interface InmuebleVista {
  readonly id: string;
  readonly calidad: CalidadArrendador;
  readonly anunciante?: string;
  readonly titulo: string;
  readonly descripcion: string;
  readonly tipo: TipoInmueble;
  readonly sector: string;
  readonly ciudad: string;
  readonly canonMensual: DineroVista;
  readonly deposito: DineroVista;
  readonly habitaciones: number;
  readonly banos: number;
  readonly areaM2: number;
  readonly capacidad: number;
  readonly amoblado: boolean;
  readonly admiteMascotas: boolean;
  readonly disponibleDesde: Fecha;
  readonly estado: EstadoInmueble;
  readonly publicadoEn: string;
  /** Quien consulta es el arrendador que lo publicó. */
  readonly propio: boolean;
  /** Solo para su arrendador, el administrador y el auditor. */
  readonly postulaciones?: ConteoPostulaciones;
  /** Postulación vigente de quien consulta, si es un arrendatario que ya postuló. */
  readonly miPostulacionId?: string | null;
}

const dinero = (centavos: bigint): DineroVista => ({ monto: aMonto(centavos), moneda: "USD" });

export function vistaInmueble(
  i: Inmueble,
  principal: Principal,
  extra: { conteo?: ConteoPostulaciones; miPostulacionId?: string | null } = {},
): InmuebleVista {
  const propio = esArrendadorDe(i, principal);
  const veConteo = propio || esUsuario(principal, "ADMIN", "AUDITOR");
  return {
    id: i.id,
    calidad: i.calidad,
    ...(i.anunciante ? { anunciante: i.anunciante } : {}),
    titulo: i.titulo,
    descripcion: i.descripcion,
    tipo: i.tipo,
    sector: i.sector,
    ciudad: i.ciudad,
    canonMensual: dinero(i.canon),
    deposito: dinero(i.deposito),
    habitaciones: i.habitaciones,
    banos: i.banos,
    areaM2: i.areaM2,
    capacidad: i.capacidad,
    amoblado: i.amoblado,
    admiteMascotas: i.admiteMascotas,
    disponibleDesde: i.disponibleDesde,
    estado: i.estado,
    publicadoEn: i.creadoEn.toISOString(),
    propio,
    ...(veConteo ? { postulaciones: extra.conteo ?? { total: 0, pendientes: 0 } } : {}),
    ...(extra.miPostulacionId !== undefined ? { miPostulacionId: extra.miPostulacionId } : {}),
  };
}

export class PublicarInmueble {
  constructor(private readonly d: Dependencias) {}

  async ejecutar(principal: Principal, datos: PublicacionInmueble): Promise<InmuebleVista> {
    autorizarPublicacion(principal);
    const canon = aCentavos(datos.canonMensual.monto);
    const deposito = aCentavos(datos.deposito.monto);
    validarPublicacion({ canon, deposito, disponibleDesde: datos.disponibleDesde });
    const ahora = this.d.reloj.ahora();
    const inmueble: Inmueble = {
      id: this.d.ids.uuid(),
      arrendadorId: principal.id,
      calidad: datos.calidad,
      ...(datos.anunciante?.trim() ? { anunciante: datos.anunciante.trim() } : {}),
      titulo: datos.titulo.trim(),
      descripcion: datos.descripcion.trim(),
      tipo: datos.tipo,
      sector: datos.sector.trim(),
      ciudad: datos.ciudad.trim(),
      canon,
      deposito,
      habitaciones: datos.habitaciones,
      banos: datos.banos,
      areaM2: datos.areaM2,
      capacidad: datos.capacidad,
      amoblado: datos.amoblado,
      admiteMascotas: datos.admiteMascotas,
      disponibleDesde: datos.disponibleDesde,
      estado: "PUBLICADO",
      creadoEn: ahora,
      actualizadoEn: ahora,
    };
    await this.d.uow.ejecutar(async (r) => {
      await r.inmuebles.crear(inmueble);
      await r.bitacora.registrar(
        {
          actor: actor(principal),
          accion: "inmueble.publicado",
          entidad: `inmueble:${inmueble.id}`,
          detalle: { calidad: inmueble.calidad, tipo: inmueble.tipo, canon: aMonto(canon) },
        },
        ahora,
      );
    });
    return vistaInmueble(inmueble, principal, { conteo: { total: 0, pendientes: 0 } });
  }
}

export interface ConsultaCatalogo {
  readonly propios: boolean;
  readonly tipo?: TipoInmueble;
  readonly estado?: EstadoInmueble;
  readonly canonMaximo?: string;
  readonly habitacionesMinimas?: number;
  readonly cursor?: string;
  readonly limit: number;
}

export interface PaginaInmuebles {
  readonly items: InmuebleVista[];
  readonly nextCursor: string | null;
}

export class ListarInmuebles {
  constructor(private readonly d: Dependencias) {}

  async ejecutar(principal: Principal, consulta: ConsultaCatalogo): Promise<PaginaInmuebles> {
    const alcance = alcanceDeCatalogo(principal, consulta.propios);
    const antesDe = consulta.cursor === undefined ? undefined : leerCursor(consulta.cursor);
    return this.d.uow.ejecutar(async (r) => {
      const filas = await r.inmuebles.listar({
        alcance,
        ...(consulta.tipo ? { tipo: consulta.tipo } : {}),
        // Quien solo ve el catálogo público no puede pedir otros estados.
        ...(consulta.estado && alcance.tipo !== "publicados" ? { estado: consulta.estado } : {}),
        ...(consulta.canonMaximo ? { canonMaximo: aCentavos(consulta.canonMaximo) } : {}),
        ...(consulta.habitacionesMinimas !== undefined
          ? { habitacionesMinimas: consulta.habitacionesMinimas }
          : {}),
        ...(antesDe ? { antesDe } : {}),
        limite: consulta.limit + 1,
      });
      const pagina = filas.slice(0, consulta.limit);
      const conteos = await r.inmuebles.contarPostulaciones(pagina.map((i) => i.id));
      const propias = await postulacionesPropias(r, principal, pagina);
      const ultimo = pagina.at(-1);
      return {
        items: pagina.map((i) => {
          const conteo = conteos.get(i.id);
          return vistaInmueble(i, principal, {
            ...(conteo ? { conteo } : {}),
            ...(propias ? { miPostulacionId: propias.get(i.id) ?? null } : {}),
          });
        }),
        nextCursor: filas.length > consulta.limit && ultimo ? escribirCursor(ultimo) : null,
      };
    });
  }
}

/** Para un arrendatario: su postulación vigente en cada inmueble de la página. */
async function postulacionesPropias(
  r: Repositorios,
  principal: Principal,
  inmuebles: readonly Inmueble[],
): Promise<Map<string, string> | undefined> {
  if (!esUsuario(principal, "ARRENDATARIO") || inmuebles.length === 0) return undefined;
  const propias = await r.postulaciones.listar({
    alcance: { tipo: "delPostulante", postulanteId: principal.id },
    limite: 100,
  });
  const ids = new Set(inmuebles.map((i) => i.id));
  return new Map(
    propias.filter((p) => ids.has(p.inmuebleId) && estaViva(p)).map((p) => [p.inmuebleId, p.id]),
  );
}

export class ObtenerInmueble {
  constructor(private readonly d: Dependencias) {}

  async ejecutar(principal: Principal, inmuebleId: string): Promise<InmuebleVista> {
    return this.d.uow.ejecutar(async (r) => {
      const inmueble = await r.inmuebles.buscar(inmuebleId);
      if (!inmueble) throw new NoEncontrado("El inmueble no existe");
      autorizarLecturaInmueble(inmueble, principal);
      const conteo = (await r.inmuebles.contarPostulaciones([inmueble.id])).get(inmueble.id);
      const propias = await postulacionesPropias(r, principal, [inmueble]);
      return vistaInmueble(inmueble, principal, {
        ...(conteo ? { conteo } : {}),
        ...(propias ? { miPostulacionId: propias.get(inmueble.id) ?? null } : {}),
      });
    });
  }
}

export class CambiarEstadoInmueble {
  constructor(private readonly d: Dependencias) {}

  async ejecutar(principal: Principal, inmuebleId: string, estado: EstadoInmueble): Promise<InmuebleVista> {
    return this.d.uow.ejecutar(async (r) => {
      const inmueble = await r.inmuebles.bloquear(inmuebleId);
      if (!inmueble) throw new NoEncontrado("El inmueble no existe");
      validarCambioDeEstado(inmueble, principal, estado);
      const ahora = this.d.reloj.ahora();
      if (estado !== inmueble.estado) {
        await r.inmuebles.actualizarEstado(inmueble.id, estado, ahora);
        await r.bitacora.registrar(
          {
            actor: actor(principal),
            accion: estado === "PAUSADO" ? "inmueble.pausado" : "inmueble.publicado",
            entidad: `inmueble:${inmueble.id}`,
            detalle: { anterior: inmueble.estado, nuevo: estado },
          },
          ahora,
        );
      }
      const conteo = (await r.inmuebles.contarPostulaciones([inmueble.id])).get(inmueble.id);
      return vistaInmueble(
        { ...inmueble, estado, actualizadoEn: ahora },
        principal,
        conteo ? { conteo } : {},
      );
    });
  }
}
