import { Conflicto } from "../../domain/errores.js";
import type {
  Atestacion,
  Contrato,
  DecisionOperacion,
  Documento,
  EfectoOperacion,
  EstadoExpediente,
  EventoAuditoria,
  Expediente,
  Hallazgo,
  Hex,
  HistorialArrendatario,
  Inmueble,
  MensajeResultadoIdp,
  OperacionContrato,
  ParametrosOperacion,
  Parte,
  Postulacion,
  RevisionHumana,
  Revocacion,
  SuscripcionWebhook,
  TipoEvento,
  Validacion,
  Vencimiento,
} from "../../domain/modelos.js";
import type {
  Bandeja,
  Bitacora,
  ConteoPostulaciones,
  EntradaAuditoria,
  FiltroAuditoria,
  FiltroExpedientes,
  FiltroInmuebles,
  FiltroPostulaciones,
  MensajeSaliente,
  RepositorioContratos,
  RepositorioDocumentos,
  RepositorioExpedientes,
  RepositorioInmuebles,
  RepositorioOperaciones,
  RepositorioPostulaciones,
  RepositorioRevocaciones,
  RepositorioSuscripciones,
  Repositorios,
  RepositorioValidaciones,
  ResumenExpediente,
  UnidadDeTrabajo,
} from "../../domain/puertos.js";
import { validarSaliente } from "../cola/mensajes.js";
import { jsonCanonico, sha256Hex } from "./canonico.js";
import { Prisma, type PrismaClient } from "./prisma/client.js";

type Tx = Prisma.TransactionClient;

/** Cada caso de uso corre en una transacción interactiva de Prisma (ADR 0017). */
export class UnidadDeTrabajoPrisma implements UnidadDeTrabajo {
  constructor(private readonly prisma: PrismaClient) {}

  ejecutar<T>(trabajo: (repositorios: Repositorios) => Promise<T>): Promise<T> {
    return this.prisma.$transaction((tx) => trabajo(repositorios(tx)), { maxWait: 10_000, timeout: 30_000 });
  }
}

export function repositorios(tx: Tx): Repositorios {
  return {
    expedientes: new ExpedientesPrisma(tx),
    documentos: new DocumentosPrisma(tx),
    validaciones: new ValidacionesPrisma(tx),
    revocaciones: new RevocacionesPrisma(tx),
    contratos: new ContratosPrisma(tx),
    operaciones: new OperacionesPrisma(tx),
    inmuebles: new InmueblesPrisma(tx),
    postulaciones: new PostulacionesPrisma(tx),
    suscripciones: new SuscripcionesPrisma(tx),
    bitacora: new BitacoraPrisma(tx),
    bandeja: new BandejaPrisma(tx),
  };
}

const bytes = (datos: Uint8Array) => new Uint8Array(datos);
const opcional = <K extends string, V>(clave: K, valor: V | null | undefined) =>
  (valor === null || valor === undefined ? {} : { [clave]: valor }) as Partial<Record<K, V>>;

class ExpedientesPrisma implements RepositorioExpedientes {
  constructor(private readonly tx: Tx) {}

  async buscar(id: string): Promise<Expediente | null> {
    const fila = await this.tx.expediente.findUnique({
      where: { id },
      include: { partes: { orderBy: { creadoEn: "asc" } } },
    });
    return fila && aExpediente(fila);
  }

  async listar(filtro: FiltroExpedientes): Promise<ResumenExpediente[]> {
    const { alcance, antesDe } = filtro;
    const condiciones: Prisma.ExpedienteWhereInput[] = [];
    if (alcance.tipo === "propios") {
      condiciones.push({
        OR: [
          { creadoPor: alcance.actor },
          ...(alcance.usuarioId ? [{ partes: { some: { externalUserId: alcance.usuarioId } } }] : []),
        ],
      });
    }
    if (filtro.estado) condiciones.push({ estado: filtro.estado });
    if (filtro.externalPropertyId) condiciones.push({ externalPropertyId: filtro.externalPropertyId });
    if (antesDe) {
      condiciones.push({
        OR: [{ creadoEn: { lt: antesDe.creadoEn } }, { creadoEn: antesDe.creadoEn, id: { lt: antesDe.id } }],
      });
    }
    const filas = await this.tx.expediente.findMany({
      where: { AND: condiciones },
      include: { partes: { orderBy: { creadoEn: "asc" } }, contrato: { select: { id: true } } },
      orderBy: [{ creadoEn: "desc" }, { id: "desc" }],
      take: filtro.limite,
    });
    if (filas.length === 0) return [];
    const conteos = await this.tx.documento.groupBy({
      by: ["expedienteId", "estado"],
      where: { expedienteId: { in: filas.map((f) => f.id) } },
      _count: { _all: true },
    });
    return filas.map((fila) => ({
      expediente: aExpediente(fila),
      documentosPorEstado: Object.fromEntries(
        conteos.filter((c) => c.expedienteId === fila.id).map((c) => [c.estado, c._count._all]),
      ),
      contratoId: fila.contrato?.id ?? null,
    }));
  }

  async bloquear(id: string): Promise<Expediente | null> {
    await this.tx.$queryRaw`SELECT id FROM "gobernanza"."expediente" WHERE id = ${id}::uuid FOR UPDATE`;
    return this.buscar(id);
  }

  async crear(e: Expediente): Promise<void> {
    await this.tx.expediente.create({
      data: {
        id: e.id,
        externalPropertyId: e.externalPropertyId,
        estado: e.estado,
        politicaVersion: e.politicaVersion,
        creadoPor: e.creadoPor,
        claveEnvuelta: bytes(e.claveEnvuelta),
        creadoEn: e.creadoEn,
        actualizadoEn: e.actualizadoEn,
      },
    });
    for (const parte of e.partes) await this.agregarParte(parte);
  }

  async actualizarEstado(id: string, estado: EstadoExpediente, ahora: Date): Promise<void> {
    await this.tx.expediente.update({ where: { id }, data: { estado, actualizadoEn: ahora } });
  }

  async agregarParte(p: Parte): Promise<void> {
    await this.tx.parte.create({
      data: {
        id: p.id,
        expedienteId: p.expedienteId,
        externalUserId: p.externalUserId,
        rol: p.rol,
        direccion: p.direccion,
        datosDeclaradosCifrados: p.datosDeclaradosCifrados ? bytes(p.datosDeclaradosCifrados) : null,
        creadoEn: p.creadoEn,
      },
    });
  }
}

type FilaExpediente = Prisma.ExpedienteGetPayload<{ include: { partes: true } }>;

function aExpediente(f: FilaExpediente): Expediente {
  return {
    id: f.id,
    externalPropertyId: f.externalPropertyId,
    estado: f.estado,
    politicaVersion: f.politicaVersion,
    creadoPor: f.creadoPor,
    claveEnvuelta: f.claveEnvuelta,
    creadoEn: f.creadoEn,
    actualizadoEn: f.actualizadoEn,
    partes: f.partes.map((p) => ({
      id: p.id,
      expedienteId: p.expedienteId,
      externalUserId: p.externalUserId,
      rol: p.rol,
      direccion: p.direccion as Hex,
      ...opcional("datosDeclaradosCifrados", p.datosDeclaradosCifrados),
      creadoEn: p.creadoEn,
    })),
  };
}

class DocumentosPrisma implements RepositorioDocumentos {
  constructor(private readonly tx: Tx) {}

  async buscar(id: string): Promise<Documento | null> {
    const fila = await this.tx.documento.findUnique({ where: { id }, include: { atestacion: true } });
    return fila && aDocumento(fila);
  }

  async buscarPorHuella(huella: Hex): Promise<Documento | null> {
    const fila = await this.tx.documento.findUnique({ where: { huella }, include: { atestacion: true } });
    return fila && aDocumento(fila);
  }

  async listarPorExpediente(expedienteId: string): Promise<Documento[]> {
    const filas = await this.tx.documento.findMany({
      where: { expedienteId },
      include: { atestacion: true },
      orderBy: { creadoEn: "asc" },
    });
    return filas.map(aDocumento);
  }

  async crear(d: Documento): Promise<void> {
    try {
      await this.tx.documento.create({
        data: {
          id: d.id,
          expedienteId: d.expedienteId,
          parteId: d.parteId,
          tipo: d.tipo,
          estado: d.estado,
          sha256: d.sha256,
          sal: d.sal,
          huella: d.huella,
          mime: d.mime,
          tamano: d.tamano,
          claveAlmacen: d.claveAlmacen,
          creadoEn: d.creadoEn,
          actualizadoEn: d.actualizadoEn,
        },
      });
    } catch (error) {
      // Índice parcial `documento_vigente`: otra petición subió el mismo tipo para la misma parte.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new Conflicto(`La parte ya tiene un documento ${d.tipo} vigente`);
      }
      throw error;
    }
  }

  async actualizar(d: Documento): Promise<void> {
    await this.tx.documento.update({
      where: { id: d.id },
      data: {
        estado: d.estado,
        motivoRechazo: d.motivoRechazo ?? null,
        oraculoOcurridoEn: d.oraculoOcurridoEn ?? null,
        actualizadoEn: d.actualizadoEn,
      },
    });
    const a = d.atestacion;
    if (!a) return;
    const datos = {
      easUid: a.easUid,
      txHash: a.txHash,
      bloque: BigInt(a.bloque),
      receptor: a.receptor,
      revisor: a.revisor ?? null,
      atestadaEn: a.atestadaEn,
      revocador: a.revocador ?? null,
      revocacionTx: a.revocacionTx ?? null,
      revocacionBloque: a.revocacionBloque === undefined ? null : BigInt(a.revocacionBloque),
      revocadaEn: a.revocadaEn ?? null,
    };
    await this.tx.atestacion.upsert({
      where: { documentoId: d.id },
      create: { documentoId: d.id, ...datos },
      update: datos,
    });
  }
}

type FilaDocumento = Prisma.DocumentoGetPayload<{ include: { atestacion: true } }>;

function aDocumento(f: FilaDocumento): Documento {
  const a = f.atestacion;
  const atestacion: Atestacion | undefined = a
    ? {
        easUid: a.easUid as Hex,
        txHash: a.txHash as Hex,
        bloque: Number(a.bloque),
        receptor: a.receptor as Hex,
        ...opcional("revisor", a.revisor as Hex | null),
        atestadaEn: a.atestadaEn,
        ...opcional("revocador", a.revocador as Hex | null),
        ...opcional("revocacionTx", a.revocacionTx as Hex | null),
        ...opcional("revocacionBloque", a.revocacionBloque === null ? null : Number(a.revocacionBloque)),
        ...opcional("revocadaEn", a.revocadaEn),
      }
    : undefined;
  return {
    id: f.id,
    expedienteId: f.expedienteId,
    parteId: f.parteId,
    tipo: f.tipo,
    estado: f.estado,
    sha256: f.sha256 as Hex,
    sal: f.sal as Hex,
    huella: f.huella as Hex,
    mime: f.mime,
    tamano: f.tamano,
    claveAlmacen: f.claveAlmacen,
    ...opcional("motivoRechazo", f.motivoRechazo),
    ...opcional("oraculoOcurridoEn", f.oraculoOcurridoEn),
    ...(atestacion ? { atestacion } : {}),
    creadoEn: f.creadoEn,
    actualizadoEn: f.actualizadoEn,
  };
}

class ValidacionesPrisma implements RepositorioValidaciones {
  constructor(private readonly tx: Tx) {}

  async buscar(id: string): Promise<Validacion | null> {
    const fila = await this.tx.validacion.findUnique({ where: { id }, include: { revisionHumana: true } });
    return fila && aValidacion(fila);
  }

  async ultimaDe(documentoId: string): Promise<Validacion | null> {
    const fila = await this.tx.validacion.findFirst({
      where: { documentoId },
      include: { revisionHumana: true },
      orderBy: { creadaEn: "desc" },
    });
    return fila && aValidacion(fila);
  }

  async crear(v: Validacion): Promise<void> {
    await this.tx.validacion.create({
      data: {
        id: v.id,
        documentoId: v.documentoId,
        decision: v.decision,
        score: v.score,
        hallazgos: v.hallazgos as unknown as Prisma.InputJsonValue,
        camposCifrados: bytes(v.camposCifrados),
        modelVersion: v.modelVersion,
        emitidoEn: v.emitidoEn,
        firma: v.firma,
        firmante: v.firmante,
        mensajeFirmado: v.mensajeFirmado as unknown as Prisma.InputJsonValue,
        creadaEn: v.creadaEn,
      },
    });
  }

  async registrarRevision(validacionId: string, r: RevisionHumana): Promise<void> {
    await this.tx.revisionHumana.create({
      data: {
        validacionId,
        adminId: r.adminId,
        decision: r.decision,
        motivo: r.motivo,
        motivoHash: r.motivoHash,
        decididoEn: r.decididoEn,
        firma: r.firma ?? null,
        firmante: r.firmante ?? null,
      },
    });
  }
}

type FilaValidacion = Prisma.ValidacionGetPayload<{ include: { revisionHumana: true } }>;

function aValidacion(f: FilaValidacion): Validacion {
  const r = f.revisionHumana;
  return {
    id: f.id,
    documentoId: f.documentoId,
    decision: f.decision,
    score: f.score,
    hallazgos: f.hallazgos as unknown as Hallazgo[],
    camposCifrados: f.camposCifrados,
    modelVersion: f.modelVersion,
    emitidoEn: f.emitidoEn,
    firma: f.firma as Hex,
    firmante: f.firmante as Hex,
    mensajeFirmado: f.mensajeFirmado as unknown as MensajeResultadoIdp,
    creadaEn: f.creadaEn,
    ...(r
      ? {
          revisionHumana: {
            adminId: r.adminId,
            decision: r.decision,
            motivo: r.motivo,
            motivoHash: r.motivoHash as Hex,
            decididoEn: r.decididoEn,
            ...opcional("firma", r.firma as Hex | null),
            ...opcional("firmante", r.firmante as Hex | null),
          },
        }
      : {}),
  };
}

class RevocacionesPrisma implements RepositorioRevocaciones {
  constructor(private readonly tx: Tx) {}

  async enCurso(documentoId: string): Promise<Revocacion | null> {
    const fila = await this.tx.revocacion.findFirst({ where: { documentoId, estado: "SOLICITADA" } });
    return fila && aRevocacion(fila);
  }

  async crear(r: Revocacion): Promise<void> {
    try {
      await this.tx.revocacion.create({ data: datosRevocacion(r) });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new Conflicto("Ya hay una revocación en curso para este documento");
      }
      throw error;
    }
  }

  async actualizar(r: Revocacion): Promise<void> {
    await this.tx.revocacion.update({ where: { id: r.id }, data: datosRevocacion(r) });
  }
}

function datosRevocacion(r: Revocacion) {
  return {
    id: r.id,
    documentoId: r.documentoId,
    estado: r.estado,
    motivo: r.motivo,
    motivoHash: r.motivoHash,
    solicitadaPor: r.solicitadaPor,
    decididoEn: r.decididoEn,
    firma: r.firma,
    firmante: r.firmante,
    rechazoMotivo: r.rechazoMotivo ?? null,
    rechazoDetalle: r.rechazoDetalle ?? null,
    creadaEn: r.creadaEn,
    actualizadaEn: r.actualizadaEn,
  };
}

function aRevocacion(f: Prisma.RevocacionGetPayload<object>): Revocacion {
  return {
    id: f.id,
    documentoId: f.documentoId,
    estado: f.estado,
    motivo: f.motivo,
    motivoHash: f.motivoHash as Hex,
    solicitadaPor: f.solicitadaPor,
    decididoEn: f.decididoEn,
    firma: f.firma as Hex,
    firmante: f.firmante as Hex,
    ...opcional("rechazoMotivo", f.rechazoMotivo),
    ...opcional("rechazoDetalle", f.rechazoDetalle),
    creadaEn: f.creadaEn,
    actualizadaEn: f.actualizadaEn,
  };
}

const fecha = (valor: Date) => valor.toISOString().slice(0, 10);
const comoFecha = (valor: string) => new Date(`${valor}T00:00:00.000Z`);
const json = (valor: unknown) => valor as Prisma.InputJsonValue;

/** Los `bigint` (centavos) se guardan como texto dentro de los JSON. */
function aJson(valor: object): Prisma.InputJsonValue {
  return json(
    Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v])),
  );
}

class ContratosPrisma implements RepositorioContratos {
  constructor(private readonly tx: Tx) {}

  async buscar(id: string): Promise<Contrato | null> {
    const fila = await this.tx.contrato.findUnique({ where: { id } });
    return fila && aContrato(fila);
  }

  async bloquear(id: string): Promise<Contrato | null> {
    await this.tx.$queryRaw`SELECT id FROM "gobernanza"."contrato" WHERE id = ${id}::uuid FOR UPDATE`;
    return this.buscar(id);
  }

  async buscarPorExpediente(expedienteId: string): Promise<Contrato | null> {
    const fila = await this.tx.contrato.findUnique({ where: { expedienteId } });
    return fila && aContrato(fila);
  }

  async crear(c: Contrato): Promise<void> {
    await this.tx.contrato.create({ data: datosContrato(c) });
  }

  async actualizar(c: Contrato): Promise<void> {
    const { id: _, expedienteId: __, ...datos } = datosContrato(c);
    await this.tx.contrato.update({ where: { id: c.id }, data: datos });
  }

  async listarActivos(): Promise<string[]> {
    const filas = await this.tx.contrato.findMany({
      where: { estado: "ACTIVO" },
      select: { id: true },
      orderBy: { creadoEn: "asc" },
    });
    return filas.map((f) => f.id);
  }

  async historialArrendatario(
    externalUserId: string,
    excluirExpedienteId?: string,
  ): Promise<HistorialArrendatario> {
    const filas = await this.tx.contrato.findMany({
      where: {
        expediente: { partes: { some: { externalUserId, rol: "ARRENDATARIO" } } },
        ...(excluirExpedienteId ? { expedienteId: { not: excluirExpedienteId } } : {}),
        // Solo cuentan los arriendos que llegaron a la cadena.
        estado: { in: ["ACTIVO", "EN_MORA", "TERMINADO"] },
      },
      select: {
        estado: true,
        deuda: true,
        operaciones: { where: { tipo: "REGISTRAR_PAGO", estado: "EJECUTADA" }, select: { efecto: true } },
      },
    });
    let pagosConMulta = 0;
    let pagosPuntuales = 0;
    for (const f of filas) {
      for (const o of f.operaciones) {
        const multa = (o.efecto as { multa?: string } | null)?.multa;
        if (multa && BigInt(multa) > 0n) pagosConMulta += 1;
        else pagosPuntuales += 1;
      }
    }
    return {
      contratos: filas.length,
      terminados: filas.filter((f) => f.estado === "TERMINADO").length,
      enMora: filas.filter((f) => f.estado === "EN_MORA").length,
      conDeuda: filas.filter((f) => f.deuda > 0n).length,
      pagosPuntuales,
      pagosConMulta,
    };
  }
}

class InmueblesPrisma implements RepositorioInmuebles {
  constructor(private readonly tx: Tx) {}

  async buscar(id: string): Promise<Inmueble | null> {
    const fila = await this.tx.inmueble.findUnique({ where: { id } });
    return fila && aInmueble(fila);
  }

  async bloquear(id: string): Promise<Inmueble | null> {
    await this.tx.$queryRaw`SELECT id FROM "gobernanza"."inmueble" WHERE id = ${id}::uuid FOR UPDATE`;
    return this.buscar(id);
  }

  async listar(filtro: FiltroInmuebles): Promise<Inmueble[]> {
    const { alcance, antesDe } = filtro;
    const condiciones: Prisma.InmuebleWhereInput[] = [];
    if (alcance.tipo === "publicados") condiciones.push({ estado: "PUBLICADO" });
    if (alcance.tipo === "delArrendador") condiciones.push({ arrendadorId: alcance.arrendadorId });
    if (filtro.estado) condiciones.push({ estado: filtro.estado });
    if (filtro.tipo) condiciones.push({ tipo: filtro.tipo });
    if (filtro.canonMaximo !== undefined) condiciones.push({ canon: { lte: filtro.canonMaximo } });
    if (filtro.habitacionesMinimas !== undefined) {
      condiciones.push({ habitaciones: { gte: filtro.habitacionesMinimas } });
    }
    if (antesDe) {
      condiciones.push({
        OR: [{ creadoEn: { lt: antesDe.creadoEn } }, { creadoEn: antesDe.creadoEn, id: { lt: antesDe.id } }],
      });
    }
    const filas = await this.tx.inmueble.findMany({
      where: { AND: condiciones },
      orderBy: [{ creadoEn: "desc" }, { id: "desc" }],
      take: filtro.limite,
    });
    return filas.map(aInmueble);
  }

  async crear(i: Inmueble): Promise<void> {
    await this.tx.inmueble.create({
      data: {
        id: i.id,
        arrendadorId: i.arrendadorId,
        calidad: i.calidad,
        anunciante: i.anunciante ?? null,
        titulo: i.titulo,
        descripcion: i.descripcion,
        tipo: i.tipo,
        sector: i.sector,
        ciudad: i.ciudad,
        canon: i.canon,
        deposito: i.deposito,
        habitaciones: i.habitaciones,
        banos: i.banos,
        areaM2: i.areaM2,
        capacidad: i.capacidad,
        amoblado: i.amoblado,
        admiteMascotas: i.admiteMascotas,
        disponibleDesde: comoFecha(i.disponibleDesde),
        estado: i.estado,
        creadoEn: i.creadoEn,
        actualizadoEn: i.actualizadoEn,
      },
    });
  }

  async actualizarEstado(id: string, estado: Inmueble["estado"], ahora: Date): Promise<void> {
    await this.tx.inmueble.update({ where: { id }, data: { estado, actualizadoEn: ahora } });
  }

  async contarPostulaciones(ids: readonly string[]): Promise<ReadonlyMap<string, ConteoPostulaciones>> {
    if (ids.length === 0) return new Map();
    const conteos = await this.tx.postulacion.groupBy({
      by: ["inmuebleId", "estado"],
      where: { inmuebleId: { in: [...ids] } },
      _count: { _all: true },
    });
    const resultado = new Map<string, ConteoPostulaciones>();
    for (const c of conteos) {
      const previo = resultado.get(c.inmuebleId) ?? { total: 0, pendientes: 0 };
      resultado.set(c.inmuebleId, {
        total: previo.total + c._count._all,
        pendientes: previo.pendientes + (c.estado === "ENVIADA" ? c._count._all : 0),
      });
    }
    return resultado;
  }
}

function aInmueble(f: Prisma.InmuebleGetPayload<object>): Inmueble {
  return {
    id: f.id,
    arrendadorId: f.arrendadorId,
    calidad: f.calidad,
    ...opcional("anunciante", f.anunciante),
    titulo: f.titulo,
    descripcion: f.descripcion,
    tipo: f.tipo,
    sector: f.sector,
    ciudad: f.ciudad,
    canon: f.canon,
    deposito: f.deposito,
    habitaciones: f.habitaciones,
    banos: f.banos,
    areaM2: f.areaM2,
    capacidad: f.capacidad,
    amoblado: f.amoblado,
    admiteMascotas: f.admiteMascotas,
    disponibleDesde: fecha(f.disponibleDesde),
    estado: f.estado,
    creadoEn: f.creadoEn,
    actualizadoEn: f.actualizadoEn,
  };
}

class PostulacionesPrisma implements RepositorioPostulaciones {
  constructor(private readonly tx: Tx) {}

  async buscar(id: string): Promise<Postulacion | null> {
    const fila = await this.tx.postulacion.findUnique({ where: { id } });
    return fila && aPostulacion(fila);
  }

  async buscarPorExpediente(expedienteId: string): Promise<Postulacion | null> {
    const fila = await this.tx.postulacion.findUnique({ where: { expedienteId } });
    return fila && aPostulacion(fila);
  }

  async bloquear(id: string): Promise<Postulacion | null> {
    await this.tx.$queryRaw`SELECT id FROM "gobernanza"."postulacion" WHERE id = ${id}::uuid FOR UPDATE`;
    return this.buscar(id);
  }

  async listarPorInmueble(inmuebleId: string): Promise<Postulacion[]> {
    const filas = await this.tx.postulacion.findMany({ where: { inmuebleId }, orderBy: { creadaEn: "asc" } });
    return filas.map(aPostulacion);
  }

  async listar(filtro: FiltroPostulaciones): Promise<Postulacion[]> {
    const { alcance, antesDe } = filtro;
    const condiciones: Prisma.PostulacionWhereInput[] = [];
    if (alcance.tipo === "delPostulante") condiciones.push({ postulanteId: alcance.postulanteId });
    if (alcance.tipo === "delArrendador")
      condiciones.push({ inmueble: { arrendadorId: alcance.arrendadorId } });
    if (filtro.inmuebleId) condiciones.push({ inmuebleId: filtro.inmuebleId });
    if (filtro.estado) condiciones.push({ estado: filtro.estado });
    if (antesDe) {
      condiciones.push({
        OR: [{ creadaEn: { lt: antesDe.creadoEn } }, { creadaEn: antesDe.creadoEn, id: { lt: antesDe.id } }],
      });
    }
    const filas = await this.tx.postulacion.findMany({
      where: { AND: condiciones },
      orderBy: [{ creadaEn: "desc" }, { id: "desc" }],
      take: filtro.limite,
    });
    return filas.map(aPostulacion);
  }

  async crear(p: Postulacion): Promise<void> {
    try {
      await this.tx.postulacion.create({
        data: {
          id: p.id,
          inmuebleId: p.inmuebleId,
          expedienteId: p.expedienteId,
          postulanteId: p.postulanteId,
          estado: p.estado,
          ocupantes: p.ocupantes,
          mascotas: p.mascotas,
          fechaIngreso: comoFecha(p.fechaIngreso),
          datosCifrados: bytes(p.datosCifrados),
          creadaEn: p.creadaEn,
          actualizadaEn: p.actualizadaEn,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new Conflicto("Ya tiene una postulación vigente para este inmueble");
      }
      throw error;
    }
  }

  async actualizar(p: Postulacion): Promise<void> {
    await this.tx.postulacion.update({
      where: { id: p.id },
      data: {
        estado: p.estado,
        motivoDecision: p.motivoDecision ?? null,
        decididaEn: p.decididaEn ?? null,
        actualizadaEn: p.actualizadaEn,
      },
    });
  }
}

function aPostulacion(f: Prisma.PostulacionGetPayload<object>): Postulacion {
  return {
    id: f.id,
    inmuebleId: f.inmuebleId,
    expedienteId: f.expedienteId,
    postulanteId: f.postulanteId,
    estado: f.estado,
    ocupantes: f.ocupantes,
    mascotas: f.mascotas,
    fechaIngreso: fecha(f.fechaIngreso),
    datosCifrados: f.datosCifrados,
    ...opcional("motivoDecision", f.motivoDecision),
    ...opcional("decididaEn", f.decididaEn),
    creadaEn: f.creadaEn,
    actualizadaEn: f.actualizadaEn,
  };
}

function datosContrato(c: Contrato) {
  const a = c.arriendo;
  return {
    id: c.id,
    expedienteId: c.expedienteId,
    estado: c.estado,
    canon: c.canon,
    deposito: c.deposito,
    inicio: comoFecha(c.inicio),
    fin: comoFecha(c.fin),
    diaDePago: c.diaDePago,
    calendario: json(c.calendario),
    politicaVersion: c.politicaVersion,
    diasGracia: c.diasGracia,
    multaBps: c.multaBps,
    arrendador: c.arrendador,
    arrendatario: c.arrendatario,
    atestaciones: [...c.atestaciones],
    creadoPor: c.creadoPor,
    motivoRechazo: c.motivoRechazo ?? null,
    leaseId: a?.leaseId ?? null,
    registroTx: a?.txHash ?? null,
    registradoEn: a?.registradoEn ?? null,
    periodosPagados: a?.periodosPagados ?? 0,
    deuda: a?.deuda ?? 0n,
    bloqueEstado: a ? BigInt(a.bloque) : null,
    firmas: json(c.firmas.map((f) => ({ ...f, firmadoEn: f.firmadoEn.toISOString() }))),
    creadoEn: c.creadoEn,
    actualizadoEn: c.actualizadoEn,
  };
}

function aContrato(f: Prisma.ContratoGetPayload<object>): Contrato {
  const firmas = f.firmas as unknown as {
    rol: "ARRENDADOR" | "ARRENDATARIO";
    firmante: Hex;
    txHash: Hex;
    firmadoEn: string;
  }[];
  return {
    id: f.id,
    expedienteId: f.expedienteId,
    estado: f.estado,
    canon: f.canon,
    deposito: f.deposito,
    inicio: fecha(f.inicio),
    fin: fecha(f.fin),
    diaDePago: f.diaDePago,
    calendario: f.calendario as unknown as Vencimiento[],
    politicaVersion: f.politicaVersion,
    diasGracia: f.diasGracia,
    multaBps: f.multaBps,
    arrendador: f.arrendador as Hex,
    arrendatario: f.arrendatario as Hex,
    atestaciones: f.atestaciones as Hex[],
    creadoPor: f.creadoPor,
    ...opcional("motivoRechazo", f.motivoRechazo),
    ...(f.leaseId && f.registroTx && f.registradoEn
      ? {
          arriendo: {
            leaseId: f.leaseId,
            txHash: f.registroTx as Hex,
            registradoEn: f.registradoEn,
            periodosPagados: f.periodosPagados,
            deuda: f.deuda,
            bloque: Number(f.bloqueEstado ?? -1),
          },
        }
      : {}),
    firmas: firmas.map((x) => ({ ...x, firmadoEn: new Date(x.firmadoEn) })),
    creadoEn: f.creadoEn,
    actualizadoEn: f.actualizadoEn,
  };
}

/** Clave de unicidad de cada operación (índice `operacion_vigente`, ADR 0019). */
function clave(p: ParametrosOperacion): string | null {
  switch (p.tipo) {
    case "FIRMAR":
      return p.rol;
    case "REGISTRAR_PAGO":
    case "MARCAR_MORA":
      return String(p.periodo);
    case "LIQUIDAR_DEUDA":
      return null;
    default:
      return "";
  }
}

const MENSAJE_UNICA: Readonly<Record<ParametrosOperacion["tipo"], string>> = {
  CREAR: "El contrato ya se está registrando on-chain",
  FIRMAR: "La firma de esta parte ya está en curso",
  ACTIVAR: "La activación del contrato ya está en curso",
  REGISTRAR_PAGO: "El período ya tiene un pago registrado o pendiente",
  MARCAR_MORA: "La mora de este período ya se está registrando",
  LIQUIDAR_DEUDA: "Operación duplicada",
  TERMINAR: "Ya hay una terminación pendiente o en curso",
};

class OperacionesPrisma implements RepositorioOperaciones {
  constructor(private readonly tx: Tx) {}

  async buscar(id: string): Promise<OperacionContrato | null> {
    const fila = await this.tx.operacionContrato.findUnique({ where: { id } });
    return fila && aOperacion(fila);
  }

  async listarPorContrato(contratoId: string): Promise<OperacionContrato[]> {
    const filas = await this.tx.operacionContrato.findMany({
      where: { contratoId },
      orderBy: [{ creadaEn: "asc" }, { id: "asc" }],
    });
    return filas.map(aOperacion);
  }

  async crear(o: OperacionContrato): Promise<void> {
    try {
      await this.tx.operacionContrato.create({ data: datosOperacion(o) });
    } catch (error) {
      // Índice parcial `operacion_vigente`: otra petición creó la misma operación.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new Conflicto(MENSAJE_UNICA[o.parametros.tipo]);
      }
      throw error;
    }
  }

  async actualizar(o: OperacionContrato): Promise<void> {
    const { id: _, contratoId: __, ...datos } = datosOperacion(o);
    await this.tx.operacionContrato.update({ where: { id: o.id }, data: datos });
  }
}

function datosOperacion(o: OperacionContrato) {
  const { tipo, ...parametros } = o.parametros;
  const d = o.decision;
  return {
    id: o.id,
    contratoId: o.contratoId,
    tipo,
    estado: o.estado,
    clave: clave(o.parametros),
    parametros: aJson(parametros),
    solicitadaPor: o.solicitadaPor,
    decisionAdminId: d?.adminId ?? null,
    decision: d?.decision ?? null,
    decisionMotivo: d?.motivo ?? null,
    motivoHash: d?.motivoHash ?? null,
    decididoEn: d?.decididoEn ?? null,
    parametrosHash: d?.parametrosHash ?? null,
    firma: d?.firma ?? null,
    firmante: d?.firmante ?? null,
    txHash: o.txHash ?? null,
    bloque: o.bloque === undefined ? null : BigInt(o.bloque),
    efecto: o.efecto ? aJson(o.efecto) : Prisma.DbNull,
    autorizador: o.autorizador ?? null,
    motivoRechazo: o.motivoRechazo ?? null,
    creadaEn: o.creadaEn,
    actualizadaEn: o.actualizadaEn,
  };
}

const MONTOS = ["monto", "multa", "aArrendador", "aArrendatario"];

function aOperacion(f: Prisma.OperacionContratoGetPayload<object>): OperacionContrato {
  const conMontos = (valor: unknown) =>
    Object.fromEntries(
      Object.entries(valor as Record<string, unknown>).map(([k, v]) => [
        k,
        MONTOS.includes(k) && typeof v === "string" ? BigInt(v) : v,
      ]),
    );
  const decision: DecisionOperacion | undefined =
    f.decisionAdminId && f.decision && f.decisionMotivo !== null && f.motivoHash && f.decididoEn
      ? {
          adminId: f.decisionAdminId,
          decision: f.decision,
          motivo: f.decisionMotivo,
          motivoHash: f.motivoHash as Hex,
          decididoEn: f.decididoEn,
          ...opcional("parametrosHash", f.parametrosHash as Hex | null),
          ...opcional("firma", f.firma as Hex | null),
          ...opcional("firmante", f.firmante as Hex | null),
        }
      : undefined;
  return {
    id: f.id,
    contratoId: f.contratoId,
    parametros: { tipo: f.tipo, ...conMontos(f.parametros) } as ParametrosOperacion,
    estado: f.estado,
    solicitadaPor: f.solicitadaPor,
    ...(decision ? { decision } : {}),
    ...opcional("txHash", f.txHash as Hex | null),
    ...opcional("bloque", f.bloque === null ? null : Number(f.bloque)),
    ...(f.efecto ? { efecto: conMontos(f.efecto) as EfectoOperacion } : {}),
    ...opcional("autorizador", f.autorizador as Hex | null),
    ...opcional("motivoRechazo", f.motivoRechazo),
    creadaEn: f.creadaEn,
    actualizadaEn: f.actualizadaEn,
  };
}

class SuscripcionesPrisma implements RepositorioSuscripciones {
  constructor(private readonly tx: Tx) {}

  async crear(s: SuscripcionWebhook): Promise<void> {
    await this.tx.suscripcionWebhook.create({
      data: {
        id: s.id,
        clienteId: s.clienteId,
        url: s.url,
        eventos: [...s.eventos],
        secretoCifrado: bytes(s.secretoCifrado),
        activa: s.activa,
        creadaEn: s.creadaEn,
      },
    });
  }

  async buscar(id: string): Promise<SuscripcionWebhook | null> {
    const fila = await this.tx.suscripcionWebhook.findUnique({ where: { id } });
    return fila && aSuscripcion(fila);
  }

  async activasPara(tipo: TipoEvento): Promise<SuscripcionWebhook[]> {
    const filas = await this.tx.suscripcionWebhook.findMany({
      where: { activa: true, eventos: { has: tipo } },
      orderBy: { creadaEn: "asc" },
    });
    return filas.map(aSuscripcion);
  }
}

function aSuscripcion(f: Prisma.SuscripcionWebhookGetPayload<object>): SuscripcionWebhook {
  return {
    id: f.id,
    clienteId: f.clienteId,
    url: f.url,
    eventos: f.eventos as TipoEvento[],
    secretoCifrado: f.secretoCifrado,
    activa: f.activa,
    creadaEn: f.creadaEn,
  };
}

/**
 * Bitácora encadenada (ADR 0017). Un candado consultivo de transacción serializa las inserciones: cada evento
 * lee el hash del último y nadie más inserta hasta su COMMIT, así la cadena no se bifurca.
 */
class BitacoraPrisma implements Bitacora {
  constructor(private readonly tx: Tx) {}

  async registrar(entrada: EntradaAuditoria, ahora: Date): Promise<void> {
    await this.tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('gobernanza.bitacora'))`;
    const ultimo = await this.tx.eventoAuditoria.findFirst({
      orderBy: { secuencia: "desc" },
      select: { hash: true },
    });
    const id = crypto.randomUUID();
    const prevHash = (ultimo?.hash as Hex | undefined) ?? null;
    const payloadHash = sha256Hex(jsonCanonico(entrada.detalle));
    await this.tx.eventoAuditoria.create({
      data: {
        id,
        actor: entrada.actor,
        accion: entrada.accion,
        entidad: entrada.entidad,
        detalle: entrada.detalle as Prisma.InputJsonValue,
        payloadHash,
        hash: hashEvento({ id, prevHash, ...entrada, ocurridoEn: ahora, payloadHash }),
        prevHash,
        ocurridoEn: ahora,
      },
    });
  }

  async listar(filtro: FiltroAuditoria): Promise<EventoAuditoria[]> {
    const { entidad } = filtro;
    const filas = await this.tx.eventoAuditoria.findMany({
      where: {
        ...(entidad ? { entidad: entidad.includes(":") ? entidad : { startsWith: `${entidad}:` } } : {}),
        ...(filtro.actor ? { actor: filtro.actor } : {}),
        ...(filtro.despuesDe === undefined ? {} : { secuencia: { gt: BigInt(filtro.despuesDe) } }),
      },
      orderBy: { secuencia: "asc" },
      take: filtro.limite,
    });
    return filas.map((f) => ({
      id: f.id,
      secuencia: Number(f.secuencia),
      actor: f.actor,
      accion: f.accion,
      entidad: f.entidad,
      ocurridoEn: f.ocurridoEn,
      hash: f.hash as Hex,
      prevHash: f.prevHash as Hex | null,
    }));
  }
}

/** Hash de un evento de la bitácora: cambia si cambia cualquier campo o el evento anterior. */
export function hashEvento(evento: {
  id: string;
  prevHash: Hex | null;
  actor: string;
  accion: string;
  entidad: string;
  ocurridoEn: Date;
  payloadHash: Hex;
}): Hex {
  return sha256Hex(
    jsonCanonico({
      id: evento.id,
      prevHash: evento.prevHash,
      actor: evento.actor,
      accion: evento.accion,
      entidad: evento.entidad,
      ocurridoEn: evento.ocurridoEn.toISOString(),
      payloadHash: evento.payloadHash,
    }),
  );
}

class BandejaPrisma implements Bandeja {
  constructor(private readonly tx: Tx) {}

  async encolar(id: string, mensaje: MensajeSaliente, ahora: Date): Promise<void> {
    validarSaliente(mensaje);
    await this.tx.outboxEvento.create({
      data: {
        id,
        destino: mensaje.destino,
        trabajo: mensaje.trabajo,
        datos: mensaje.datos as Prisma.InputJsonValue,
        creadoEn: ahora,
      },
    });
  }
}
