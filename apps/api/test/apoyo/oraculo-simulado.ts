import { randomBytes, randomUUID } from "node:crypto";
import { type ConnectionOptions, type Job, Queue, Worker } from "bullmq";
import { recoverTypedDataAddress } from "viem";
import type { Hex, MensajeResultadoIdp } from "../../src/domain/modelos.js";
import {
  COLA_ORACULO,
  COLA_RESULTADOS_ORACULO,
  TRABAJO_RESULTADO_ATESTACION,
} from "../../src/infrastructure/cola/mensajes.js";
import {
  TIPOS_DECISION,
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

export interface TrabajoRecibido {
  readonly nombre: string;
  readonly datos: Atestar | Revocar;
}

/**
 * Oráculo sin cadena: consume `oraculo.atestaciones`, verifica las firmas EIP-712 como `apps/oracle` (IDP y
 * administradores autorizados) y responde en `api.resultados-oraculo`.
 */
export class OraculoSimulado {
  readonly recibidos: TrabajoRecibido[] = [];
  private rechazo: string | undefined;
  private readonly trabajador: Worker;
  private readonly resultados: Queue;
  private bloque = 1_000;

  constructor(
    conexion: ConnectionOptions,
    private readonly chainId: number,
    private readonly administradores: () => readonly Hex[],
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
    this.recibidos.push({ nombre: trabajo.name, datos: trabajo.data });
    const ocurridoEn = new Date().toISOString();
    const base = { id: randomUUID(), ocurridoEn };
    const motivo = this.rechazo;
    this.rechazo = undefined;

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

  private async publicar(resultado: Record<string, unknown>): Promise<void> {
    await this.resultados.add(TRABAJO_RESULTADO_ATESTACION, resultado, { jobId: String(resultado.id) });
  }
}

function bytes32(): Hex {
  return `0x${randomBytes(32).toString("hex")}`;
}
