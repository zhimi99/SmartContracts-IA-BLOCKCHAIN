import { randomBytes, randomUUID } from "node:crypto";
import { type ConnectionOptions, type Job, Queue, Worker } from "bullmq";
import { encodeAbiParameters, keccak256, parseAbiParameters, recoverTypedDataAddress } from "viem";
import type { Hex, MensajeResultadoIdp } from "../../src/domain/modelos.js";
import {
  COLA_ORACULO,
  COLA_RESULTADOS_ORACULO,
  TRABAJO_RESULTADO_ATESTACION,
  TRABAJO_RESULTADO_OPERACION,
} from "../../src/infrastructure/cola/mensajes.js";
import {
  TIPOS_ARRIENDO,
  TIPOS_DECISION,
  TIPOS_DECISION_ARRIENDO,
  TIPOS_RESULTADO,
  TIPOS_REVOCACION,
} from "../../src/infrastructure/custodia/custodia-hkdf.js";
import { CUENTA_IDP } from "./idp-simulado.js";

interface Atestar {
  id: string;
  documentoId: string;
  receptor: Hex;
  resultado: MensajeResultadoIdp;
  firma: Hex;
  decisionAdministrador?: {
    docHash: Hex;
    resultadoDigest: Hex;
    decision: number;
    motivoHash: Hex;
    decididoEn: number;
    firma: Hex;
  };
}

interface Revocar {
  id: string;
  documentoId: string;
  easUid: Hex;
  docHash: Hex;
  motivoHash: Hex;
  decididoEn: number;
  firma: Hex;
}

interface Terminos {
  arrendador: Hex;
  arrendatario: Hex;
  canon: string;
  deposito: string;
  inicio: number;
  fin: number;
  periodos: number;
  diasGracia: number;
  multaBps: number;
  versionPolitica: number;
}

export interface Operar {
  id: string;
  operacionId: string;
  contratoId: string;
  operacion: string;
  parametros: Record<string, unknown> & {
    terminos?: Terminos;
    atestaciones?: Hex[];
    calendario?: number[];
    firma?: Hex;
    periodo?: number;
    pagadoEn?: number;
    monto?: string;
    motivo?: string;
  };
  decisionAdministrador?: {
    leaseId: string;
    parametrosHash: Hex;
    motivoHash: Hex;
    decididoEn: number;
    firma: Hex;
  };
}

/** Lo que guarda el `LeaseManager` simulado de cada arriendo. */
interface Arriendo {
  leaseId: string;
  terminos: Terminos;
  calendario: number[];
  estado: "VALIDADO" | "FIRMADO" | "ACTIVO" | "EN_MORA" | "TERMINADO";
  firmas: Set<string>;
  periodosPagados: number;
  deuda: bigint;
}

export interface TrabajoRecibido {
  readonly nombre: string;
  readonly datos: Atestar | Revocar;
}

const CODIGOS: Record<string, number> = { ACTIVAR: 3, REGISTRAR_PAGO: 4, LIQUIDAR_DEUDA: 6, TERMINAR: 7 };
const MOTIVOS: Record<string, number> = { FIN_DE_PLAZO: 0, MUTUO_ACUERDO: 1, INCUMPLIMIENTO: 2 };

class Rechazo extends Error {
  constructor(
    readonly motivo: string,
    detalle: string,
  ) {
    super(detalle);
  }
}

/**
 * Oráculo sin cadena: consume `oraculo.atestaciones`, verifica las firmas EIP-712 como `apps/oracle` (IDP,
 * administradores autorizados y partes del arriendo) y responde en `api.resultados-oraculo`. Las operaciones
 * del arriendo se aplican a un `LeaseManager` en memoria con sus mismas reglas.
 */
export class OraculoSimulado {
  readonly recibidos: TrabajoRecibido[] = [];
  /** Operaciones del arriendo recibidas, en orden. */
  readonly operaciones: Operar[] = [];
  /** Arriendos por contrato. */
  readonly arriendos = new Map<string, Arriendo>();
  /**
   * Los archivos de integración comparten la base de datos y `lease_id` es único: cada oráculo simulado numera sus
   * arriendos desde un punto distinto, como lo haría otro `LeaseManager`.
   */
  private siguienteLease = Date.now();
  private rechazo: string | undefined;
  private readonly trabajador: Worker;
  private readonly resultados: Queue;
  private bloque = 1_000;

  constructor(
    conexion: ConnectionOptions,
    private readonly chainId: number,
    private readonly administradores: () => readonly Hex[],
    private readonly leaseManager: Hex,
  ) {
    this.resultados = new Queue(COLA_RESULTADOS_ORACULO, { connection: conexion });
    this.trabajador = new Worker(COLA_ORACULO, (trabajo) => this.procesar(trabajo), { connection: conexion });
  }

  /** El próximo trabajo se rechaza con el motivo, como si la transacción se hubiera revertido. */
  rechazarProximo(motivo: string): void {
    this.rechazo = motivo;
  }

  async cerrar(): Promise<void> {
    await this.trabajador.close();
    await this.resultados.close();
  }

  private async procesar(trabajo: Job): Promise<void> {
    const ocurridoEn = new Date().toISOString();
    const base = { id: randomUUID(), ocurridoEn };
    const motivo = this.rechazo;
    this.rechazo = undefined;

    if (trabajo.name === "operar-arriendo") {
      this.operaciones.push(trabajo.data as Operar);
      await this.operar(trabajo.data as Operar, base, motivo);
      return;
    }
    this.recibidos.push({ nombre: trabajo.name, datos: trabajo.data });
    if (trabajo.name === "atestar-documento") {
      const m = trabajo.data as Atestar;
      const rechazo = motivo ?? (await this.verificarAtestacion(m));
      const resultado = rechazo
        ? { ...base, documentoId: m.documentoId, estado: "RECHAZADO", motivo: rechazo }
        : {
            ...base,
            documentoId: m.documentoId,
            estado: "ATESTADO",
            easUid: bytes32(),
            txHash: bytes32(),
            bloque: this.bloque++,
            receptor: m.receptor,
            ...(m.decisionAdministrador ? { revisor: await this.administrador(m) } : {}),
          };
      await this.publicar(resultado);
      return;
    }
    const m = trabajo.data as Revocar;
    const revocador = await recoverTypedDataAddress({
      domain: this.dominio("GobernanzaBEMANI"),
      types: TIPOS_REVOCACION,
      primaryType: "RevocacionAtestacion",
      message: {
        easUid: m.easUid,
        docHash: m.docHash,
        motivoHash: m.motivoHash,
        decididoEn: BigInt(m.decididoEn),
      },
      signature: m.firma,
    });
    const rechazo = motivo ?? (this.autorizado(revocador) ? undefined : "ADMINISTRADOR_NO_AUTORIZADO");
    await this.publicar(
      rechazo
        ? { ...base, documentoId: m.documentoId, estado: "REVOCACION_RECHAZADA", motivo: rechazo }
        : {
            ...base,
            documentoId: m.documentoId,
            estado: "REVOCADO",
            easUid: m.easUid,
            txHash: bytes32(),
            bloque: this.bloque++,
            revocador,
          },
    );
  }

  private async operar(m: Operar, base: { id: string; ocurridoEn: string }, motivo?: string): Promise<void> {
    const comun = { ...base, operacionId: m.operacionId, contratoId: m.contratoId, operacion: m.operacion };
    try {
      if (motivo) throw new Rechazo(motivo, "Rechazo simulado");
      const { arriendo, efecto, autorizador } = await this.ejecutar(m);
      await this.publicar(
        {
          ...comun,
          estado: "EJECUTADA",
          leaseId: arriendo.leaseId,
          txHash: bytes32(),
          bloque: this.bloque++,
          efecto,
          arriendo: {
            estado: arriendo.estado,
            periodosPagados: arriendo.periodosPagados,
            deuda: arriendo.deuda.toString(),
          },
          ...(autorizador ? { autorizador } : {}),
        },
        TRABAJO_RESULTADO_OPERACION,
      );
    } catch (error) {
      if (!(error instanceof Rechazo)) throw error;
      await this.publicar(
        { ...comun, estado: "RECHAZADA", motivo: error.motivo, detalle: error.message },
        TRABAJO_RESULTADO_OPERACION,
      );
    }
  }

  private async ejecutar(
    m: Operar,
  ): Promise<{ arriendo: Arriendo; efecto: Record<string, unknown>; autorizador?: Hex }> {
    const p = m.parametros;
    if (m.operacion === "CREAR") {
      if (this.arriendos.has(m.contratoId)) throw new Rechazo("ARRIENDO_YA_REGISTRADO", "Ya existe");
      const terminos = p.terminos as Terminos;
      const calendario = p.calendario ?? [];
      if (calendario.length !== terminos.periodos) throw new Rechazo("CALENDARIO_INVALIDO", "Períodos");
      if ((p.atestaciones ?? []).length < 2)
        throw new Rechazo("TRANSACCION_REVERTIDA", "MissingPartyAttestation");
      const arriendo: Arriendo = {
        leaseId: String(this.siguienteLease++),
        terminos,
        calendario,
        estado: "VALIDADO",
        firmas: new Set(),
        periodosPagados: 0,
        deuda: 0n,
      };
      this.arriendos.set(m.contratoId, arriendo);
      return { arriendo, efecto: {} };
    }
    const arriendo = this.arriendos.get(m.contratoId);
    if (!arriendo) throw new Rechazo("ARRIENDO_NO_ENCONTRADO", "Sin arriendo");
    const revertir = (detalle: string) => new Rechazo("TRANSACCION_REVERTIDA", detalle);
    const t = arriendo.terminos;

    if (m.operacion === "FIRMAR") {
      if (arriendo.estado !== "VALIDADO") throw revertir("InvalidStatus");
      const firmante = await recoverTypedDataAddress({
        domain: {
          name: "LeaseManager",
          version: "1",
          chainId: this.chainId,
          verifyingContract: this.leaseManager,
        },
        types: TIPOS_ARRIENDO,
        primaryType: "LeaseSignature",
        message: {
          leaseId: BigInt(arriendo.leaseId),
          landlord: t.arrendador,
          tenant: t.arrendatario,
          rent: BigInt(t.canon),
          deposit: BigInt(t.deposito),
          startsAt: BigInt(t.inicio),
          endsAt: BigInt(t.fin),
          periods: t.periodos,
          graceDays: t.diasGracia,
          lateFeeBps: t.multaBps,
          policyVersion: t.versionPolitica,
          schedule: arriendo.calendario.map(BigInt),
        },
        signature: p.firma as Hex,
      });
      if (![t.arrendador, t.arrendatario].some((d) => d.toLowerCase() === firmante.toLowerCase())) {
        throw revertir(`InvalidSigner(${firmante})`);
      }
      if (arriendo.firmas.has(firmante)) throw revertir(`AlreadySigned(${firmante})`);
      arriendo.firmas.add(firmante);
      if (arriendo.firmas.size === 2) arriendo.estado = "FIRMADO";
      return { arriendo, efecto: { firmante } };
    }

    if (m.operacion === "MARCAR_MORA") {
      if (arriendo.estado !== "ACTIVO") throw revertir("InvalidStatus");
      if (p.periodo !== arriendo.periodosPagados) throw new Rechazo("PERIODO_NO_PENDIENTE", "Período");
      const vence = arriendo.calendario[arriendo.periodosPagados] ?? 0;
      if (Date.now() / 1000 <= vence + t.diasGracia * 86_400) throw revertir("GracePeriodNotOver");
      arriendo.estado = "EN_MORA";
      return { arriendo, efecto: { periodo: p.periodo } };
    }

    const autorizador = await this.verificarDecision(m, arriendo);
    switch (m.operacion) {
      case "ACTIVAR":
        if (arriendo.estado !== "FIRMADO") throw revertir("InvalidStatus");
        arriendo.estado = "ACTIVO";
        return { arriendo, efecto: {}, autorizador };
      case "REGISTRAR_PAGO": {
        if (arriendo.estado !== "ACTIVO" && arriendo.estado !== "EN_MORA") throw revertir("InvalidStatus");
        if (p.periodo !== arriendo.periodosPagados) throw new Rechazo("PERIODO_NO_PENDIENTE", "Período");
        const vence = arriendo.calendario[arriendo.periodosPagados] ?? 0;
        const tarde = (p.pagadoEn ?? 0) > vence + t.diasGracia * 86_400;
        const multa = tarde ? (BigInt(t.canon) * BigInt(t.multaBps)) / 10_000n : 0n;
        arriendo.deuda += multa;
        arriendo.periodosPagados++;
        arriendo.estado = "ACTIVO";
        return { arriendo, efecto: { periodo: p.periodo, multa: multa.toString() }, autorizador };
      }
      case "LIQUIDAR_DEUDA": {
        const monto = BigInt(p.monto ?? "0");
        if (monto > arriendo.deuda) throw revertir("DebtExceeded");
        arriendo.deuda -= monto;
        return { arriendo, efecto: {}, autorizador };
      }
      case "TERMINAR": {
        if (arriendo.estado !== "ACTIVO" && arriendo.estado !== "EN_MORA") throw revertir("InvalidStatus");
        // Como el LeaseManager (ADR 0026): primero se imputa el canon de los períodos vencidos e impagos.
        let periodo = arriendo.periodosPagados;
        while (
          periodo < arriendo.calendario.length &&
          (arriendo.calendario[periodo] ?? 0) <= Date.now() / 1000
        ) {
          periodo++;
        }
        arriendo.deuda += BigInt(t.canon) * BigInt(periodo - arriendo.periodosPagados);
        const deposito = BigInt(t.deposito);
        // biome-ignore lint/complexity/useMathMinMax: Math.min no admite bigint.
        const aArrendador = arriendo.deuda < deposito ? arriendo.deuda : deposito;
        arriendo.deuda -= aArrendador;
        arriendo.estado = "TERMINADO";
        return {
          arriendo,
          efecto: { aArrendador: aArrendador.toString(), aArrendatario: (deposito - aArrendador).toString() },
          autorizador,
        };
      }
      default:
        throw new Rechazo("TRANSACCION_REVERTIDA", `Operación desconocida ${m.operacion}`);
    }
  }

  /** `DecisionArriendo` firmada por un administrador autorizado, para este arriendo y estos parámetros. */
  private async verificarDecision(m: Operar, arriendo: Arriendo): Promise<Hex> {
    const d = m.decisionAdministrador;
    if (!d) throw new Rechazo("DECISION_REQUERIDA", "Sin decisión");
    const administrador = await recoverTypedDataAddress({
      domain: this.dominio("GobernanzaBEMANI"),
      types: TIPOS_DECISION_ARRIENDO,
      primaryType: "DecisionArriendo",
      message: {
        operacionId: m.operacionId,
        leaseId: BigInt(d.leaseId),
        operacion: CODIGOS[m.operacion] ?? 0,
        parametrosHash: d.parametrosHash,
        motivoHash: d.motivoHash,
        decididoEn: BigInt(d.decididoEn),
      },
      signature: d.firma,
    });
    if (!this.autorizado(administrador)) throw new Rechazo("ADMINISTRADOR_NO_AUTORIZADO", administrador);
    if (d.leaseId !== arriendo.leaseId) throw new Rechazo("DECISION_INVALIDA", "Otro arriendo");
    if (d.parametrosHash !== hashParametros(m)) throw new Rechazo("DECISION_INVALIDA", "Otros parámetros");
    return administrador;
  }

  private async verificarAtestacion(m: Atestar): Promise<string | undefined> {
    const firmante = await recoverTypedDataAddress({
      domain: this.dominio("GobernanzaIDP"),
      types: TIPOS_RESULTADO,
      primaryType: "ResultadoValidacion",
      message: { ...m.resultado, emitidoEn: BigInt(m.resultado.emitidoEn) },
      signature: m.firma,
    });
    if (firmante !== CUENTA_IDP.address) return "FIRMANTE_NO_AUTORIZADO";
    if (m.resultado.decision === 1) return undefined;
    if (m.resultado.decision !== 2 || !m.decisionAdministrador) return "DECISION_NO_APROBADA";
    return this.autorizado(await this.administrador(m)) ? undefined : "ADMINISTRADOR_NO_AUTORIZADO";
  }

  private async administrador(m: Atestar): Promise<Hex> {
    const d = m.decisionAdministrador;
    if (!d) throw new Error("Sin decisión del administrador");
    return recoverTypedDataAddress({
      domain: this.dominio("GobernanzaBEMANI"),
      types: TIPOS_DECISION,
      primaryType: "DecisionRevision",
      message: {
        docHash: d.docHash,
        resultadoDigest: d.resultadoDigest,
        decision: d.decision,
        motivoHash: d.motivoHash,
        decididoEn: BigInt(d.decididoEn),
      },
      signature: d.firma,
    });
  }

  private autorizado(direccion: Hex): boolean {
    return this.administradores().some((a) => a.toLowerCase() === direccion.toLowerCase());
  }

  private dominio(name: "GobernanzaBEMANI" | "GobernanzaIDP") {
    return { name, version: "1", chainId: this.chainId } as const;
  }

  private async publicar(
    resultado: Record<string, unknown>,
    nombre = TRABAJO_RESULTADO_ATESTACION,
  ): Promise<void> {
    await this.resultados.add(nombre, resultado, { jobId: String(resultado.id) });
  }
}

/** keccak-256 de `abi.encode` de los parámetros, calculado aparte del adaptador de la API. */
function hashParametros({ operacion, parametros: p }: Operar): Hex {
  switch (operacion) {
    case "REGISTRAR_PAGO":
      return keccak256(
        encodeAbiParameters(parseAbiParameters("uint32, uint64"), [p.periodo ?? 0, BigInt(p.pagadoEn ?? 0)]),
      );
    case "LIQUIDAR_DEUDA":
      return keccak256(encodeAbiParameters(parseAbiParameters("uint128"), [BigInt(p.monto ?? "0")]));
    case "TERMINAR":
      return keccak256(encodeAbiParameters(parseAbiParameters("uint8"), [MOTIVOS[p.motivo ?? ""] ?? 255]));
    default:
      return keccak256("0x");
  }
}

function bytes32(): Hex {
  return `0x${randomBytes(32).toString("hex")}`;
}
