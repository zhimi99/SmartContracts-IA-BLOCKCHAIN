import { encodeFunctionData, parseEventLogs, type TransactionReceipt } from "viem";
import { type ArriendoOnChain, type EfectoOperacion, MotivoTerminacion } from "../../domain/arriendo.js";
import type { Direccion, Hex, TransaccionPreparada } from "../../domain/modelos.js";
import type {
  ConfirmacionOperacion,
  DatosOperacion,
  Difusion,
  LedgerArriendos,
} from "../../domain/puertos.js";
import { ABI_LEASE_MANAGER, ESTADOS_LEASE } from "./abi-lease-manager.js";
import type { CuentaOraculo } from "./cuenta-oraculo.js";

/** Operaciones del `LeaseManager` firmadas con la cuenta del oráculo (ADR 0016). */
export class LedgerLeaseManager implements LedgerArriendos {
  constructor(
    private readonly cuenta: CuentaOraculo,
    private readonly leaseManager: Direccion,
  ) {}

  prepararOperacion(datos: DatosOperacion): Promise<TransaccionPreparada> {
    return this.cuenta.firmar(this.leaseManager, codificarLlamada(datos), ABI_LEASE_MANAGER);
  }

  difundir(transaccionFirmada: Hex): Promise<Difusion> {
    return this.cuenta.difundir(transaccionFirmada);
  }

  async buscarConfirmacion(txHash: Hex): Promise<ConfirmacionOperacion | null> {
    const recibo = await this.cuenta.buscarRecibo(txHash);
    return recibo && this.confirmacion(recibo);
  }

  async esperarConfirmacion(txHash: Hex): Promise<ConfirmacionOperacion | null> {
    const recibo = await this.cuenta.esperarRecibo(txHash);
    return recibo && this.confirmacion(recibo);
  }

  async consultarArriendo(leaseId: string, bloque?: number): Promise<ArriendoOnChain> {
    const arriendo = await this.cuenta.publico.readContract({
      address: this.leaseManager,
      abi: ABI_LEASE_MANAGER,
      functionName: "getLease",
      args: [BigInt(leaseId)],
      ...(bloque === undefined ? {} : { blockNumber: BigInt(bloque) }),
    });
    const estado = ESTADOS_LEASE[arriendo.status];
    if (!estado || estado === "NINGUNO")
      throw new Error(`El arriendo ${leaseId} no existe en el LeaseManager`);
    return { estado, periodosPagados: arriendo.paidPeriods, deuda: arriendo.debt.toString() };
  }

  /** Lee los eventos del `LeaseManager` en el recibo; sin ninguno, la operación no tuvo efecto. */
  private confirmacion(recibo: TransactionReceipt): ConfirmacionOperacion {
    const bloque = Number(recibo.blockNumber);
    const eventos =
      recibo.status === "success"
        ? parseEventLogs({ abi: ABI_LEASE_MANAGER, logs: recibo.logs }).filter(
            (e) => e.address.toLowerCase() === this.leaseManager.toLowerCase(),
          )
        : [];
    if (eventos.length === 0) return { exitosa: false, bloque, efecto: {} };

    let leaseId: string | undefined;
    let efecto: EfectoOperacion = {};
    for (const evento of eventos) {
      switch (evento.eventName) {
        case "LeaseCreated":
          leaseId = evento.args.leaseId.toString();
          break;
        case "LeaseSigned":
          efecto = { ...efecto, firmante: evento.args.signer };
          break;
        case "PaymentRecorded":
          efecto = { ...efecto, periodo: evento.args.period, multa: evento.args.lateFee.toString() };
          break;
        case "LeaseDelinquent":
          efecto = { ...efecto, periodo: evento.args.period };
          break;
        case "LeaseTerminated":
          efecto = {
            ...efecto,
            aArrendador: evento.args.toLandlord.toString(),
            aArrendatario: evento.args.toTenant.toString(),
          };
          break;
      }
    }
    return { exitosa: true, bloque, ...(leaseId ? { leaseId } : {}), efecto };
  }
}

/** Calldata de la función del `LeaseManager` que corresponde a la instrucción. */
export function codificarLlamada({ instruccion, leaseId, venceEn }: DatosOperacion): Hex {
  const abi = ABI_LEASE_MANAGER;
  if (instruccion.operacion === "CREAR") {
    const t = instruccion.terminos;
    const terminos = {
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
    };
    // El calendario queda fijado on-chain y las partes lo firman con los términos (ADR 0026).
    return encodeFunctionData({
      abi,
      functionName: "createLease",
      args: [terminos, instruccion.calendario.map(BigInt), instruccion.atestaciones],
    });
  }

  const id = BigInt(requerido(leaseId, "leaseId"));
  switch (instruccion.operacion) {
    case "FIRMAR":
      return encodeFunctionData({ abi, functionName: "sign", args: [id, instruccion.firma] });
    case "ACTIVAR":
      return encodeFunctionData({ abi, functionName: "activate", args: [id] });
    case "REGISTRAR_PAGO":
      return encodeFunctionData({
        abi,
        functionName: "recordPayment",
        args: [id, BigInt(requerido(venceEn, "venceEn")), BigInt(instruccion.pagadoEn)],
      });
    case "MARCAR_MORA":
      return encodeFunctionData({
        abi,
        functionName: "markDelinquent",
        args: [id, BigInt(requerido(venceEn, "venceEn"))],
      });
    case "LIQUIDAR_DEUDA":
      return encodeFunctionData({ abi, functionName: "settleDebt", args: [id, BigInt(instruccion.monto)] });
    case "TERMINAR":
      return encodeFunctionData({
        abi,
        functionName: "terminate",
        args: [id, MotivoTerminacion[instruccion.motivo]],
      });
  }
}

function requerido<T>(valor: T | undefined, campo: string): T {
  if (valor === undefined) throw new Error(`La operación necesita ${campo}`);
  return valor;
}
