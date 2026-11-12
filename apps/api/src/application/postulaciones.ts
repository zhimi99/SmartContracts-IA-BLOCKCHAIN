import {
  alcanceDePostulaciones,
  autorizarDecision,
  autorizarLecturaPostulacion,
  autorizarPostulacion,
  autorizarRetiro,
  esArrendadorDe,
} from "../domain/catalogo.js";
import { aCentavos, aMonto } from "../domain/contrato.js";
import { NoEncontrado, SolicitudInvalida } from "../domain/errores.js";
import { validarNuevaParte } from "../domain/expediente.js";
import type {
  DatosPostulante,
  Documento,
  EstadoPostulacion,
  Expediente,
  Fecha,
  Inmueble,
  Parte,
  Postulacion,
  TipoDocumento,
} from "../domain/modelos.js";
import { POLITICA_VIGENTE, politica } from "../domain/politica.js";
import { actor, esUsuario, type Principal } from "../domain/principal.js";
import type { Repositorios } from "../domain/puertos.js";
import { calcularPuntaje, type DocumentoEvaluado, type Puntaje, verificacionDe } from "../domain/puntaje.js";
import type { Dependencias } from "./dependencias.js";
import { contextoParte, escribirCursor, leerCursor } from "./expedientes.js";
import { contextoCampos } from "./validar-documento.js";
import type { DineroVista } from "./vistas.js";

/**
 * Postulaciones a los inmuebles del catálogo (ADR 0028). Cada postulación abre un expediente con el postulante
 * como arrendatario: sus documentos pasan por la misma IA, la misma revisión humana y la misma atestación que
 * cualquier otro. Al aceptarla, el arrendador entra como parte y el expediente sigue hacia el contrato on-chain.
 */

/** Contexto del cifrado de los datos declarados en la postulación (ADR 0018). */
export const contextoPostulacion = (postulacionId: string) => `postulacion:${postulacionId}`;

const codificador = new TextEncoder();
const decodificador = new TextDecoder();

export interface DatosPostulacion {
  readonly nombreDeclarado: string;
  readonly identificacionDeclarada: string;
  readonly ingresoMensual: DineroVista;
  readonly ocupantes: number;
  readonly mascotas: boolean;
  readonly fechaIngreso: Fecha;
  readonly mensaje?: string;
}

export interface DocumentoPostulanteVista {
  readonly id: string;
  readonly tipo: TipoDocumento;
  readonly estado: Documento["estado"];
  readonly scoreIa?: number;
  readonly revisadoPorHumano: boolean;
}

export interface PostulacionVista {
  readonly id: string;
  readonly inmuebleId: string;
  readonly inmueble: { readonly titulo: string; readonly sector: string; readonly canonMensual: DineroVista };
  readonly expedienteId: string;
  readonly postulanteId: string;
  readonly estado: EstadoPostulacion;
  /** Solo para el postulante, el arrendador del inmueble y el administrador. */
  readonly nombrePostulante?: string;
  /** Solo para el postulante y el administrador: el arrendador ve la relación canon/ingreso del puntaje. */
  readonly ingresoMensual?: DineroVista;
  readonly mensaje?: string;
  readonly ocupantes: number;
  readonly mascotas: boolean;
  readonly fechaIngreso: Fecha;
  readonly documentos: DocumentoPostulanteVista[];
  readonly puntaje: Puntaje;
  readonly motivoDecision?: string;
  readonly creadaEn: string;
  readonly decididaEn?: string;
}

interface Evaluacion {
  readonly datos: DatosPostulante;
  readonly documentos: DocumentoPostulanteVista[];
  readonly puntaje: Puntaje;
}

export class Postular {
  constructor(private readonly d: Dependencias) {}

  async ejecutar(
    principal: Principal,
    inmuebleId: string,
    datos: DatosPostulacion,
  ): Promise<PostulacionVista> {
    const ingreso = aCentavos(datos.ingresoMensual.monto);
    if (Number.isNaN(Date.parse(`${datos.fechaIngreso}T00:00:00Z`))) {
      throw new SolicitudInvalida("fechaIngreso no es una fecha válida");
    }
    const { clave, envuelta } = await this.d.claves.nuevaClaveDeDatos();
    return this.d.uow.ejecutar(async (r) => {
      const inmueble = await r.inmuebles.bloquear(inmuebleId);
      if (!inmueble) throw new NoEncontrado("El inmueble no existe");
      autorizarPostulacion(inmueble, principal, await r.postulaciones.listarPorInmueble(inmuebleId));

      const ahora = this.d.reloj.ahora();
      const expedienteId = this.d.ids.uuid();
      const parteId = this.d.ids.uuid();
      const id = this.d.ids.uuid();
      const nombre = datos.nombreDeclarado.trim();
      // Nombre e identificación quedan como datos declarados de la parte: el IDP los compara con la cédula.
      const declarados = this.d.cifrador.cifrar(
        clave,
        codificador.encode(
          JSON.stringify({ nombreDeclarado: nombre, identificacionDeclarada: datos.identificacionDeclarada }),
        ),
        contextoParte(parteId),
      );
      const parte: Parte = {
        id: parteId,
        expedienteId,
        externalUserId: principal.id,
        rol: "ARRENDATARIO",
        direccion: this.d.custodia.direccion(principal.id),
        datosDeclaradosCifrados: declarados,
        creadoEn: ahora,
      };
      const expediente: Expediente = {
        id: expedienteId,
        externalPropertyId: inmueble.id,
        estado: "ABIERTO",
        politicaVersion: POLITICA_VIGENTE,
        creadoPor: actor(principal),
        claveEnvuelta: envuelta,
        creadoEn: ahora,
        actualizadoEn: ahora,
        partes: [parte],
      };
      const privados: DatosPostulante = {
        nombreDeclarado: nombre,
        ingresoMensual: ingreso,
        ...(datos.mensaje?.trim() ? { mensaje: datos.mensaje.trim() } : {}),
      };
      const postulacion: Postulacion = {
        id,
        inmuebleId,
        expedienteId,
        postulanteId: principal.id,
        estado: "ENVIADA",
        ocupantes: datos.ocupantes,
        mascotas: datos.mascotas,
        fechaIngreso: datos.fechaIngreso,
        datosCifrados: this.d.cifrador.cifrar(
          clave,
          codificador.encode(
            JSON.stringify({ ...privados, ingresoMensual: privados.ingresoMensual.toString() }),
          ),
          contextoPostulacion(id),
        ),
        creadaEn: ahora,
        actualizadaEn: ahora,
      };
      await r.expedientes.crear(expediente);
      await r.postulaciones.crear(postulacion);
      await r.bitacora.registrar(
        {
          actor: actor(principal),
          accion: "expediente.creado",
          entidad: `expediente:${expedienteId}`,
          detalle: { politicaVersion: POLITICA_VIGENTE, partes: ["ARRENDATARIO"], origen: "postulacion" },
        },
        ahora,
      );
      await r.bitacora.registrar(
        {
          actor: actor(principal),
          accion: "postulacion.recibida",
          entidad: `postulacion:${id}`,
          detalle: { inmuebleId, expedienteId },
        },
        ahora,
      );
      const evaluacion = await evaluar(this.d, r, postulacion, inmueble, expediente);
      return vistaPostulacion(postulacion, inmueble, evaluacion, principal);
    });
  }
}

/** Datos descifrados, documentos vigentes del postulante y su puntaje BEMANI. */
async function evaluar(
  d: Dependencias,
  r: Repositorios,
  p: Postulacion,
  inmueble: Inmueble,
  expediente?: Expediente,
): Promise<Evaluacion> {
  const e = expediente ?? (await r.expedientes.buscar(p.expedienteId));
  if (!e) throw new NoEncontrado("El expediente de la postulación no existe");
  const clave = await d.claves.abrirClaveDeDatos(e.claveEnvuelta);
  const json = JSON.parse(
    decodificador.decode(d.cifrador.descifrar(clave, p.datosCifrados, contextoPostulacion(p.id))),
  ) as { nombreDeclarado: string; ingresoMensual: string; mensaje?: string };
  const datos: DatosPostulante = {
    nombreDeclarado: json.nombreDeclarado,
    ingresoMensual: BigInt(json.ingresoMensual),
    ...(json.mensaje ? { mensaje: json.mensaje } : {}),
  };

  const parte = e.partes.find((x) => x.externalUserId === p.postulanteId);
  const todos = parte
    ? (await r.documentos.listarPorExpediente(e.id)).filter((x) => x.parteId === parte.id)
    : [];
  // El vigente de cada tipo es el más reciente: un rechazado se reemplaza subiendo otro.
  const vigentes = new Map<TipoDocumento, Documento>();
  for (const doc of [...todos].sort((a, b) => b.creadoEn.getTime() - a.creadoEn.getTime())) {
    if (!vigentes.has(doc.tipo)) vigentes.set(doc.tipo, doc);
  }
  const documentos: DocumentoPostulanteVista[] = [];
  let ingresoVerificado: bigint | undefined;
  for (const doc of vigentes.values()) {
    const v = await r.validaciones.ultimaDe(doc.id);
    documentos.push({
      id: doc.id,
      tipo: doc.tipo,
      estado: doc.estado,
      ...(v ? { scoreIa: v.score } : {}),
      revisadoPorHumano: v?.revisionHumana?.decision === "APROBADO",
    });
    if (doc.tipo === "ROL_DE_PAGOS" && doc.estado === "ATESTADO" && v) {
      const campos = JSON.parse(
        decodificador.decode(d.cifrador.descifrar(clave, v.camposCifrados, contextoCampos(v.id))),
      ) as Record<string, string | null>;
      ingresoVerificado = leerMonto(campos.ingresoNeto);
    }
  }
  const evaluados: DocumentoEvaluado[] = documentos.map((x) => ({
    tipo: x.tipo,
    estado: x.estado,
    revisadoPorHumano: x.revisadoPorHumano,
    ...(x.scoreIa !== undefined ? { scoreIa: x.scoreIa } : {}),
  }));
  const puntaje = calcularPuntaje({
    canon: inmueble.canon,
    capacidad: inmueble.capacidad,
    admiteMascotas: inmueble.admiteMascotas,
    disponibleDesde: inmueble.disponibleDesde,
    ocupantes: p.ocupantes,
    mascotas: p.mascotas,
    fechaIngreso: p.fechaIngreso,
    ingresoDeclarado: datos.ingresoMensual,
    ...(ingresoVerificado !== undefined ? { ingresoVerificado } : {}),
    obligatorios: politica(e.politicaVersion).documentosObligatorios.ARRENDATARIO,
    documentos: evaluados,
    historial: await r.contratos.historialArrendatario(p.postulanteId, e.id),
  });
  return { datos, documentos, puntaje };
}

/** `"1450.00"` o `"1.450,00"` → centavos; lo que no se puede leer se ignora. */
function leerMonto(texto: string | null | undefined): bigint | undefined {
  if (!texto) return undefined;
  const normalizado = texto.replace(/[^\d.,]/g, "");
  const decimal = /,\d{1,2}$/.test(normalizado)
    ? normalizado.replaceAll(".", "").replace(",", ".")
    : normalizado.replaceAll(",", "");
  try {
    return aCentavos(decimal);
  } catch {
    return undefined;
  }
}

function vistaPostulacion(
  p: Postulacion,
  inmueble: Inmueble,
  { datos, documentos, puntaje }: Evaluacion,
  principal: Principal,
): PostulacionVista {
  const esPostulante = principal.tipo === "usuario" && principal.id === p.postulanteId;
  const esAdmin = esUsuario(principal, "ADMIN");
  const veIdentidad = esPostulante || esAdmin || esArrendadorDe(inmueble, principal);
  return {
    id: p.id,
    inmuebleId: p.inmuebleId,
    inmueble: {
      titulo: inmueble.titulo,
      sector: inmueble.sector,
      canonMensual: { monto: aMonto(inmueble.canon), moneda: "USD" },
    },
    expedienteId: p.expedienteId,
    postulanteId: p.postulanteId,
    estado: p.estado,
    ...(veIdentidad ? { nombrePostulante: datos.nombreDeclarado } : {}),
    ...(esPostulante || esAdmin
      ? { ingresoMensual: { monto: aMonto(datos.ingresoMensual), moneda: "USD" as const } }
      : {}),
    ...(veIdentidad && datos.mensaje ? { mensaje: datos.mensaje } : {}),
    ocupantes: p.ocupantes,
    mascotas: p.mascotas,
    fechaIngreso: p.fechaIngreso,
    documentos,
    puntaje,
    ...(p.motivoDecision ? { motivoDecision: p.motivoDecision } : {}),
    creadaEn: p.creadaEn.toISOString(),
    ...(p.decididaEn ? { decididaEn: p.decididaEn.toISOString() } : {}),
  };
}

export class ObtenerPostulacion {
  constructor(private readonly d: Dependencias) {}

  async ejecutar(principal: Principal, postulacionId: string): Promise<PostulacionVista> {
    return this.d.uow.ejecutar(async (r) => {
      const { postulacion, inmueble } = await cargar(r, postulacionId, false);
      autorizarLecturaPostulacion(postulacion, inmueble, principal);
      return vistaPostulacion(
        postulacion,
        inmueble,
        await evaluar(this.d, r, postulacion, inmueble),
        principal,
      );
    });
  }
}

async function cargar(r: Repositorios, postulacionId: string, bloquear: boolean) {
  const postulacion = bloquear
    ? await r.postulaciones.bloquear(postulacionId)
    : await r.postulaciones.buscar(postulacionId);
  if (!postulacion) throw new NoEncontrado("La postulación no existe");
  const inmueble = bloquear
    ? await r.inmuebles.bloquear(postulacion.inmuebleId)
    : await r.inmuebles.buscar(postulacion.inmuebleId);
  if (!inmueble) throw new NoEncontrado("El inmueble no existe");
  return { postulacion, inmueble };
}

export interface ConsultaPostulaciones {
  readonly inmuebleId?: string;
  readonly estado?: EstadoPostulacion;
  readonly cursor?: string;
  readonly limit: number;
}

export interface PaginaPostulaciones {
  readonly items: PostulacionVista[];
  readonly nextCursor: string | null;
}

/**
 * El arrendatario ve sus postulaciones; el arrendador, las de sus inmuebles; el administrador y el auditor,
 * todas. Cada una trae su puntaje: la lista es la que el arrendador ordena para decidir.
 */
export class ListarPostulaciones {
  constructor(private readonly d: Dependencias) {}

  async ejecutar(principal: Principal, consulta: ConsultaPostulaciones): Promise<PaginaPostulaciones> {
    const alcance = alcanceDePostulaciones(principal);
    const antesDe = consulta.cursor === undefined ? undefined : leerCursor(consulta.cursor);
    return this.d.uow.ejecutar(async (r) => {
      const filas = await r.postulaciones.listar({
        alcance,
        ...(consulta.inmuebleId ? { inmuebleId: consulta.inmuebleId } : {}),
        ...(consulta.estado ? { estado: consulta.estado } : {}),
        ...(antesDe ? { antesDe } : {}),
        limite: consulta.limit + 1,
      });
      const pagina = filas.slice(0, consulta.limit);
      const inmuebles = new Map<string, Inmueble>();
      const items: PostulacionVista[] = [];
      for (const p of pagina) {
        let inmueble = inmuebles.get(p.inmuebleId);
        if (!inmueble) {
          const encontrado = await r.inmuebles.buscar(p.inmuebleId);
          if (!encontrado) continue;
          inmueble = encontrado;
          inmuebles.set(inmueble.id, inmueble);
        }
        items.push(vistaPostulacion(p, inmueble, await evaluar(this.d, r, p, inmueble), principal));
      }
      const ultimo = pagina.at(-1);
      return {
        items,
        nextCursor:
          filas.length > consulta.limit && ultimo
            ? escribirCursor({ creadoEn: ultimo.creadaEn, id: ultimo.id })
            : null,
      };
    });
  }
}

export class DecidirPostulacion {
  constructor(private readonly d: Dependencias) {}

  async ejecutar(
    principal: Principal,
    postulacionId: string,
    datos: { decision: "ACEPTADA" | "RECHAZADA"; motivo?: string },
  ): Promise<PostulacionVista> {
    return this.d.uow.ejecutar(async (r) => {
      const { postulacion, inmueble } = await cargar(r, postulacionId, true);
      const expediente = await r.expedientes.bloquear(postulacion.expedienteId);
      if (!expediente) throw new NoEncontrado("El expediente de la postulación no existe");
      const previa = await evaluar(this.d, r, postulacion, inmueble, expediente);
      const verificados =
        verificacionDe(
          politica(expediente.politicaVersion).documentosObligatorios.ARRENDATARIO,
          previa.documentos,
        ) === "COMPLETA";
      autorizarDecision(postulacion, inmueble, principal, datos.decision, verificados);

      const ahora = this.d.reloj.ahora();
      const motivo = datos.motivo?.trim();
      const decidida: Postulacion = {
        ...postulacion,
        estado: datos.decision,
        ...(motivo ? { motivoDecision: motivo } : {}),
        decididaEn: ahora,
        actualizadaEn: ahora,
      };
      await r.postulaciones.actualizar(decidida);
      if (datos.decision === "ACEPTADA") {
        await this.aceptar(r, principal, decidida, inmueble, expediente, ahora);
      } else {
        await r.expedientes.actualizarEstado(expediente.id, "RECHAZADO", ahora);
      }
      await r.bitacora.registrar(
        {
          actor: actor(principal),
          accion: datos.decision === "ACEPTADA" ? "postulacion.aceptada" : "postulacion.rechazada",
          entidad: `postulacion:${postulacion.id}`,
          detalle: {
            inmuebleId: inmueble.id,
            expedienteId: expediente.id,
            puntaje: previa.puntaje.total,
            nivel: previa.puntaje.nivel,
          },
        },
        ahora,
      );
      return vistaPostulacion(decidida, inmueble, previa, principal);
    });
  }

  /**
   * El arrendador entra al expediente como su parte ARRENDADOR (sube su cédula y el certificado de propiedad y
   * sigue al contrato), el inmueble queda reservado y las demás postulaciones vivas se cierran.
   */
  private async aceptar(
    r: Repositorios,
    principal: Principal,
    postulacion: Postulacion,
    inmueble: Inmueble,
    expediente: Expediente,
    ahora: Date,
  ): Promise<void> {
    validarNuevaParte(expediente, inmueble.arrendadorId, "ARRENDADOR");
    await r.expedientes.agregarParte({
      id: this.d.ids.uuid(),
      expedienteId: expediente.id,
      externalUserId: inmueble.arrendadorId,
      rol: "ARRENDADOR",
      direccion: this.d.custodia.direccion(inmueble.arrendadorId),
      creadoEn: ahora,
    });
    await r.inmuebles.actualizarEstado(inmueble.id, "RESERVADO", ahora);
    for (const otra of await r.postulaciones.listarPorInmueble(inmueble.id)) {
      if (otra.id === postulacion.id || otra.estado !== "ENVIADA") continue;
      await r.postulaciones.actualizar({
        ...otra,
        estado: "RECHAZADA",
        motivoDecision: "El inmueble se reservó para otro postulante",
        decididaEn: ahora,
        actualizadaEn: ahora,
      });
      await r.expedientes.actualizarEstado(otra.expedienteId, "RECHAZADO", ahora);
      await r.bitacora.registrar(
        {
          actor: actor(principal),
          accion: "postulacion.rechazada",
          entidad: `postulacion:${otra.id}`,
          detalle: { inmuebleId: inmueble.id, expedienteId: otra.expedienteId, motivo: "inmueble_reservado" },
        },
        ahora,
      );
    }
  }
}

export class RetirarPostulacion {
  constructor(private readonly d: Dependencias) {}

  async ejecutar(principal: Principal, postulacionId: string): Promise<PostulacionVista> {
    return this.d.uow.ejecutar(async (r) => {
      const { postulacion, inmueble } = await cargar(r, postulacionId, true);
      autorizarRetiro(postulacion, principal);
      const ahora = this.d.reloj.ahora();
      const retirada: Postulacion = {
        ...postulacion,
        estado: "RETIRADA",
        decididaEn: ahora,
        actualizadaEn: ahora,
      };
      await r.postulaciones.actualizar(retirada);
      await r.expedientes.actualizarEstado(postulacion.expedienteId, "CERRADO", ahora);
      await r.bitacora.registrar(
        {
          actor: actor(principal),
          accion: "postulacion.retirada",
          entidad: `postulacion:${postulacion.id}`,
          detalle: { inmuebleId: inmueble.id, expedienteId: postulacion.expedienteId },
        },
        ahora,
      );
      return vistaPostulacion(retirada, inmueble, await evaluar(this.d, r, retirada, inmueble), principal);
    });
  }
}
