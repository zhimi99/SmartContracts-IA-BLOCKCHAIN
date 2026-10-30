import { type Job, Queue } from "bullmq";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { crearOraculo, type Oraculo } from "../../src/contenedor.js";
import {
  COLA_ATESTACIONES,
  COLA_RESULTADOS,
  TRABAJO_ATESTAR,
  TRABAJO_REVOCAR,
} from "../../src/infrastructure/cola/mensajes.js";
import { ABI_EAS } from "../../src/infrastructure/ledger/abi-eas.js";
import {
  ADMINISTRADOR,
  clientePublico,
  configuracion,
  entorno,
  hexAleatorio,
  ORACULO,
  solicitudFirmada,
  solicitudRevisada,
  solicitudRevocacion,
} from "./apoyo.js";

/** De punta a punta: cola de la API → oráculo → EAS en anvil → cola de resultados. */
describe("oráculo completo", () => {
  let oraculo: Oraculo;
  let redis: Redis;
  let entrada: Queue;
  let salida: Queue;

  beforeAll(async () => {
    oraculo = await crearOraculo(configuracion());
    await oraculo.iniciar();
    redis = new Redis(entorno().redisUrl, { maxRetriesPerRequest: null });
    entrada = new Queue(COLA_ATESTACIONES, { connection: redis });
    salida = new Queue(COLA_RESULTADOS, { connection: redis });
  });

  afterAll(async () => {
    await oraculo.detener();
    await entrada.close();
    await salida.close();
    redis.disconnect();
  });

  async function esperarResultado(jobId: string): Promise<Job> {
    for (let i = 0; i < 100; i++) {
      const trabajo = await salida.getJob(jobId);
      if (trabajo) return trabajo;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`No llegó el resultado ${jobId}`);
  }

  async function atestaciones(receptor: `0x${string}`) {
    return clientePublico().getContractEvents({
      address: entorno().eas,
      abi: ABI_EAS,
      eventName: "Attested",
      args: { recipient: receptor },
      fromBlock: 0n,
    });
  }

  it("atesta un documento aprobado y responde a la API una sola vez por documento", async () => {
    const solicitud = await solicitudFirmada();
    await entrada.add(TRABAJO_ATESTAR, solicitud, { attempts: 3 });

    const resultado = await esperarResultado(`${solicitud.documentoId}.ATESTADO`);
    expect(resultado.data).toMatchObject({
      documentoId: solicitud.documentoId,
      estado: "ATESTADO",
      receptor: solicitud.receptor,
    });
    const [evento] = await atestaciones(solicitud.receptor);
    expect(evento?.args).toMatchObject({ attester: ORACULO.address, uid: resultado.data.easUid });

    // La API reintenta el mismo documento con otro mensaje: no hay segunda atestación.
    await resultado.remove();
    await entrada.add(TRABAJO_ATESTAR, { ...solicitud, id: crypto.randomUUID() });
    expect((await esperarResultado(`${solicitud.documentoId}.ATESTADO`)).data.easUid).toBe(
      resultado.data.easUid,
    );
    expect(await atestaciones(solicitud.receptor)).toHaveLength(1);
  });

  it("rechaza un resultado vencido sin escribir en la cadena", async () => {
    const solicitud = await solicitudFirmada(Math.floor(Date.now() / 1000) - 7_200);
    await entrada.add(TRABAJO_ATESTAR, solicitud);

    const resultado = await esperarResultado(`${solicitud.documentoId}.RECHAZADO.RESULTADO_VENCIDO`);
    expect(resultado.data).toMatchObject({ estado: "RECHAZADO", motivo: "RESULTADO_VENCIDO" });
    expect(await atestaciones(solicitud.receptor)).toHaveLength(0);
  });

  it("un mensaje que no cumple el contrato falla sin reintentos", async () => {
    const trabajo = await entrada.add(TRABAJO_ATESTAR, { documentoId: "x" }, { attempts: 5 });
    for (let i = 0; i < 50 && !(await trabajo.isFailed()); i++) await new Promise((r) => setTimeout(r, 100));

    const fallido = await entrada.getJob(trabajo.id ?? "");
    expect(await fallido?.isFailed()).toBe(true);
    expect(fallido?.attemptsMade).toBe(1);
  });

  it("atesta un caso en revisión humana aprobado por un administrador", async () => {
    const solicitud = await solicitudRevisada();
    await entrada.add(TRABAJO_ATESTAR, solicitud);

    const resultado = await esperarResultado(`${solicitud.documentoId}.ATESTADO`);
    expect(resultado.data).toMatchObject({ estado: "ATESTADO", revisor: ADMINISTRADOR.address });
    expect(await atestaciones(solicitud.receptor)).toHaveLength(1);
  });

  it("revoca por decisión del administrador y EAS deja la atestación revocada", async () => {
    const solicitud = await solicitudFirmada();
    await entrada.add(TRABAJO_ATESTAR, solicitud);
    const { easUid } = (await esperarResultado(`${solicitud.documentoId}.ATESTADO`)).data;

    const revocacion = await solicitudRevocacion(solicitud.documentoId, easUid, solicitud.resultado.docHash);
    await entrada.add(TRABAJO_REVOCAR, revocacion);

    const resultado = await esperarResultado(`${solicitud.documentoId}.REVOCADO`);
    expect(resultado.data).toMatchObject({ estado: "REVOCADO", easUid, revocador: ADMINISTRADOR.address });
    const atestacion = await clientePublico().readContract({
      address: entorno().eas,
      abi: ABI_EAS,
      functionName: "getAttestation",
      args: [easUid],
    });
    expect(atestacion.revocationTime).toBeGreaterThan(0n);
  });

  it("rechaza revocar un documento sin atestación e informa el motivo", async () => {
    const documentoId = crypto.randomUUID();
    await entrada.add(
      TRABAJO_REVOCAR,
      await solicitudRevocacion(documentoId, hexAleatorio(), hexAleatorio()),
    );

    const resultado = await esperarResultado(`${documentoId}.REVOCACION_RECHAZADA.ATESTACION_NO_ENCONTRADA`);
    expect(resultado.data).toMatchObject({
      estado: "REVOCACION_RECHAZADA",
      motivo: "ATESTACION_NO_ENCONTRADA",
    });
  });

  it("expone su estado en /salud", async () => {
    const respuesta = await fetch("http://127.0.0.1:18081/salud");
    expect(respuesta.status).toBe(200);
    expect(await respuesta.json()).toMatchObject({ estado: "ok", cuenta: ORACULO.address, chainId: 31337 });
  });
});
