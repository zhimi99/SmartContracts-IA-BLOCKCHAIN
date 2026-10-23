import { Conflicto } from "../../domain/errores.js";
import type {
  Atestacion,
  Documento,
  EstadoExpediente,
  EventoAuditoria,
  Expediente,
  Hallazgo,
  Hex,
  MensajeResultadoIdp,
  Parte,
  RevisionHumana,
  Revocacion,
  SuscripcionWebhook,
  TipoEvento,
  Validacion,
} from "../../domain/modelos.js";
import type {
  Bandeja,
  Bitacora,
  EntradaAuditoria,
  FiltroAuditoria,
  MensajeSaliente,
  RepositorioDocumentos,
  RepositorioExpedientes,
  RepositorioRevocaciones,
  RepositorioSuscripciones,
  Repositorios,
  RepositorioValidaciones,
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
