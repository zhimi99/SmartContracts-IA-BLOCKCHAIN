import { randomUUID } from "node:crypto";
import { type Job, Queue } from "bullmq";
import { Redis } from "ioredis";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { crearOraculo, type Oraculo } from "../../src/contenedor.js";
import type { Instruccion, SolicitudOperacion, TerminosArriendo } from "../../src/domain/arriendo.js";
import {
  COLA_ATESTACIONES,
  COLA_RESULTADOS,
  TRABAJO_ATESTAR,
  TRABAJO_OPERAR,
} from "../../src/infrastructure/cola/mensajes.js";
import { ABI_LEASE_MANAGER } from "../../src/infrastructure/ledger/abi-lease-manager.js";
import {
  clientePublico,
  configuracion,
  entorno,
  firmaArriendo,
  ledgerArriendos,
  SIN_ROL,
  solicitudFirmada,
  solicitudOperacion,
} from "./apoyo.js";

const DIA = 86_400;

/** De punta a punta sobre el LeaseManager desplegado en anvil (ADR 0016), a través de las colas. */
describe("operaciones del arriendo", () => {
  let oraculo: Oraculo;
  let redis: Redis;
  let entrada: Queue;
  let salida: Queue;
  const arrendador = privateKeyToAccount(generatePrivateKey());
  const arrendatario = privateKeyToAccount(generatePrivateKey());
  const atestaciones: `0x${string}`[] = [];

  beforeAll(async () => {
    oraculo = await crearOraculo(configuracion());
    await oraculo.iniciar();
    redis = new Redis(entorno().redisUrl, { maxRetriesPerRequest: null });
    entrada = new Queue(COLA_ATESTACIONES, { connection: redis });
    salida = new Queue(COLA_RESULTADOS, { connection: redis });

    // Regla 1: cada parte tiene un documento atestado por el oráculo.
    for (const parte of [arrendador, arrendatario]) {
      const solicitud = await solicitudFirmada(undefined, undefined, parte.address);
      await entrada.add(TRABAJO_ATESTAR, solicitud);
      atestaciones.push((await esperar(`${solicitud.documentoId}.ATESTADO`)).data.easUid);
    }
  });

  afterAll(async () => {
    await oraculo.detener();
    await entrada.close();
    await salida.close();
    redis.disconnect();
  });

  async function esperar(jobId: string): Promise<Job> {
    for (let i = 0; i < 150; i++) {
      const trabajo = await salida.getJob(jobId);
      if (trabajo) return trabajo;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`No llegó el resultado ${jobId}`);
  }

  /** Encola la operación y devuelve el resultado que publica el oráculo. */
  async function ejecutar(solicitud: SolicitudOperacion, sufijo = "EJECUTADA") {
    const { instruccion, decisionAdministrador, ...resto } = solicitud;
    const { operacion, ...parametros } = instruccion;
    await entrada.add(TRABAJO_OPERAR, {
      ...resto,
      operacion,
      parametros,
      ...(decisionAdministrador ? { decisionAdministrador } : {}),
    });
    return (await esperar(`${solicitud.operacionId}.${sufijo}`)).data;
  }

  /** Términos de un arriendo que empezó hace 70 días: dos períodos ya vencieron. */
  function terminos(): { terminos: TerminosArriendo; calendario: number[] } {
    const ahora = Math.floor(Date.now() / 1000);
    return {
      terminos: {
        arrendador: arrendador.address,
        arrendatario: arrendatario.address,
        canon: "45000",
        deposito: "90000",
        inicio: ahora - 70 * DIA,
        fin: ahora + 60 * DIA,
        periodos: 3,
        diasGracia: 5,
        multaBps: 500,
        versionPolitica: 1,
      },
      calendario: [ahora - 60 * DIA, ahora - 30 * DIA, ahora + 5 * DIA],
    };
  }

  async function crearArriendo(contratoId: string) {
    const { terminos: t, calendario } = terminos();
    const crear: Instruccion = { operacion: "CREAR", terminos: t, atestaciones, calendario };
    const resultado = await ejecutar(await solicitudOperacion(contratoId, crear));
    return { leaseId: resultado.leaseId as string, terminos: t, calendario, resultado };
  }

  it("recorre el ciclo de vida: crear, firmar, activar, pagar, mora, multa y terminar", async () => {
    const contratoId = randomUUID();
    const { leaseId, terminos: t, calendario, resultado: creado } = await crearArriendo(contratoId);
    expect(creado).toMatchObject({
      estado: "EJECUTADA",
      operacion: "CREAR",
      arriendo: { estado: "VALIDADO", periodosPagados: 0, deuda: "0" },
    });
    const operar = async (instruccion: Instruccion) =>
      ejecutar(await solicitudOperacion(contratoId, instruccion, leaseId));

    const firmaArrendador = await operar({
      operacion: "FIRMAR",
      firma: await firmaArriendo(arrendador, leaseId, t, calendario),
    });
    expect(firmaArrendador).toMatchObject({
      efecto: { firmante: arrendador.address },
      arriendo: { estado: "VALIDADO" },
    });
    const firmaArrendatario = await operar({
      operacion: "FIRMAR",
      firma: await firmaArriendo(arrendatario, leaseId, t, calendario),
    });
    expect(firmaArrendatario).toMatchObject({ arriendo: { estado: "FIRMADO" } });

    const activado = await operar({ operacion: "ACTIVAR" });
    expect(activado).toMatchObject({ arriendo: { estado: "ACTIVO" } });
    expect(activado.autorizador).toBeDefined();

    // Período 0 pagado dentro del plazo de gracia: sin multa.
    const alDia = await operar({
      operacion: "REGISTRAR_PAGO",
      periodo: 0,
      pagadoEn: (calendario[0] ?? 0) + DIA,
    });
    expect(alDia).toMatchObject({ efecto: { periodo: 0, multa: "0" }, arriendo: { periodosPagados: 1 } });

    // El período 1 venció hace 30 días con 5 de gracia: mora, y luego pago con multa del 5 % del canon.
    expect(await operar({ operacion: "MARCAR_MORA", periodo: 1 })).toMatchObject({
      efecto: { periodo: 1 },
      arriendo: { estado: "EN_MORA" },
    });
    const atrasado = await operar({
      operacion: "REGISTRAR_PAGO",
      periodo: 1,
      pagadoEn: Math.floor(Date.now() / 1000) - 60,
    });
    expect(atrasado).toMatchObject({
      efecto: { periodo: 1, multa: "2250" },
      arriendo: { estado: "ACTIVO", periodosPagados: 2, deuda: "2250" },
    });

    expect(await operar({ operacion: "LIQUIDAR_DEUDA", monto: "2250" })).toMatchObject({
      arriendo: { deuda: "0" },
    });
    expect(await operar({ operacion: "TERMINAR", motivo: "MUTUO_ACUERDO" })).toMatchObject({
      efecto: { aArrendador: "0", aArrendatario: "90000" },
      arriendo: { estado: "TERMINADO" },
    });
  });

  it("al terminar por incumplimiento cobra del depósito el canon vencido e impago (ADR 0026)", async () => {
    const contratoId = randomUUID();
    const { leaseId, terminos: t, calendario } = await crearArriendo(contratoId);
    const operar = async (instruccion: Instruccion) =>
      ejecutar(await solicitudOperacion(contratoId, instruccion, leaseId));
    for (const parte of [arrendador, arrendatario]) {
      await operar({ operacion: "FIRMAR", firma: await firmaArriendo(parte, leaseId, t, calendario) });
    }
    await operar({ operacion: "ACTIVAR" });

    // Los períodos 0 y 1 vencieron sin pago: 2 × 450 = 900, todo el depósito, va al arrendador.
    const fijado = await clientePublico().readContract({
      address: entorno().leaseManager,
      abi: ABI_LEASE_MANAGER,
      functionName: "getSchedule",
      args: [BigInt(leaseId)],
    });
    expect(fijado).toEqual(calendario.map(BigInt));
    expect(await operar({ operacion: "TERMINAR", motivo: "INCUMPLIMIENTO" })).toMatchObject({
      efecto: { aArrendador: "90000", aArrendatario: "0" },
      arriendo: { estado: "TERMINADO", periodosPagados: 0, deuda: "0" },
    });
  });

  it("no crea dos arriendos para un contrato aunque cambie el operacionId", async () => {
    const contratoId = randomUUID();
    const { terminos: t, calendario } = terminos();
    const crear = await solicitudOperacion(contratoId, {
      operacion: "CREAR",
      terminos: t,
      atestaciones,
      calendario,
    });
    const primero = await ejecutar(crear);

    // La API reintenta con el mismo operacionId: misma respuesta, sin otra transacción.
    await (await salida.getJob(`${crear.operacionId}.EJECUTADA`))?.remove();
    expect((await ejecutar({ ...crear, id: randomUUID() })).txHash).toBe(primero.txHash);

    const otro = { ...crear, id: randomUUID(), operacionId: randomUUID() };
    expect(await ejecutar(otro, "RECHAZADA.ARRIENDO_YA_REGISTRADO")).toMatchObject({
      leaseId: primero.leaseId,
    });
  });

  it("rechaza lo que no autorizó un administrador, lo que no está pendiente y lo que el contrato no admite", async () => {
    const contratoId = randomUUID();
    const { leaseId } = await crearArriendo(contratoId);

    const deTercero = await solicitudOperacion(contratoId, { operacion: "ACTIVAR" }, leaseId, SIN_ROL);
    expect(await ejecutar(deTercero, "RECHAZADA.ADMINISTRADOR_NO_AUTORIZADO")).toMatchObject({
      motivo: "ADMINISTRADOR_NO_AUTORIZADO",
    });

    const adelantado = await solicitudOperacion(
      contratoId,
      { operacion: "REGISTRAR_PAGO", periodo: 1, pagadoEn: Math.floor(Date.now() / 1000) },
      leaseId,
    );
    expect(await ejecutar(adelantado, "RECHAZADA.PERIODO_NO_PENDIENTE")).toMatchObject({
      detalle: expect.stringContaining("(0)"),
    });

    // Sin las firmas de las partes el contrato no se activa: el oráculo informa el error del LeaseManager.
    const sinFirmas = await solicitudOperacion(contratoId, { operacion: "ACTIVAR" }, leaseId);
    expect(await ejecutar(sinFirmas, "RECHAZADA.TRANSACCION_REVERTIDA")).toMatchObject({
      detalle: `InvalidStatus(${leaseId}, 1)`,
    });
  });

  it("consultar un arriendo que no existe es un error", async () => {
    await expect(ledgerArriendos().consultarArriendo("999999")).rejects.toThrow(/no existe/);
  });
});
