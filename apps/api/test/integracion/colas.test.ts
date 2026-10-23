import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { type Job, Queue } from "bullmq";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { DocumentoVista, ExpedienteVista } from "../../src/application/vistas.js";
import {
  COLA_EVENTOS,
  COLA_RESULTADOS_ORACULO,
  COLA_VALIDACIONES,
  COLA_WEBHOOKS,
} from "../../src/infrastructure/cola/mensajes.js";
import { EntornoApi, PLATAFORMA, pdf } from "../apoyo/entorno-api.js";
import { hasta } from "../apoyo/esperar.js";

/**
 * Colas y reintentos con el IDP caído y la decisión del administrador protegida con segundo factor
 * (`API_EXIGIR_MFA_ADMIN`).
 */
let e: EntornoApi;
let redis: Redis;
let plataformaCaida: Server;
let suscripcionCaida: string;
const colas = new Map<string, Queue>();

function cola(nombre: string): Queue {
  let c = colas.get(nombre);
  if (!c) {
    c = new Queue(nombre, { connection: redis });
    colas.set(nombre, c);
  }
  return c;
}

/** Espera a que el trabajo termine (completado o fallido sin más reintentos) y lo devuelve. */
async function terminado(nombreCola: string, id: string): Promise<{ trabajo: Job; estado: string }> {
  const estado = await hasta(
    async () => {
      const actual = await cola(nombreCola).getJobState(id);
      return actual === "completed" || actual === "failed" ? actual : undefined;
    },
    { descripcion: `trabajo ${id} de ${nombreCola}` },
  );
  // Se lee después de terminar: una copia anterior tendría los intentos sin actualizar.
  const trabajo = await cola(nombreCola).getJob(id);
  if (!trabajo) throw new Error(`El trabajo ${id} desapareció de ${nombreCola}`);
  return { trabajo, estado };
}

async function suscribir(token: string, url: string): Promise<string> {
  const r = await e.llamar<{ id: string }>({
    metodo: "POST",
    ruta: "/v1/webhooks",
    token,
    cuerpo: { url, eventos: ["documento.rechazado"] },
    operacion: "suscribirWebhook",
  });
  expect(r.codigo).toBe(201);
  return r.cuerpo.id;
}

beforeAll(async () => {
  // Nadie escucha en el puerto 9: cada validación falla como un IDP caído.
  e = await EntornoApi.iniciar({ IDP_URL: "http://127.0.0.1:9", API_EXIGIR_MFA_ADMIN: "true" });
  redis = new Redis(inject("redisUrl"), { maxRetriesPerRequest: null });
  plataformaCaida = createServer((_, respuesta) => respuesta.writeHead(500).end());
  await new Promise<void>((listo) => plataformaCaida.listen(0, "127.0.0.1", listo));

  const { access_token: token } = (
    await e.llamar<{ access_token: string }>({
      metodo: "POST",
      ruta: "/v1/oauth/token",
      clave: null,
      cabeceras: { "content-type": "application/x-www-form-urlencoded" },
      cuerpo: `grant_type=client_credentials&client_id=${PLATAFORMA.clienteId}&client_secret=${PLATAFORMA.secreto}`,
    })
  ).cuerpo;
  await suscribir(token, e.receptor.url);
  suscripcionCaida = await suscribir(
    token,
    `http://127.0.0.1:${(plataformaCaida.address() as AddressInfo).port}/webhooks`,
  );
});

afterAll(async () => {
  await Promise.all([...colas.values()].map((c) => c.close()));
  redis?.disconnect();
  await new Promise((listo) => plataformaCaida?.close(listo));
  await e?.cerrar();
});

describe("validación con el IDP caído", () => {
  it("rechaza el documento cuando la cola agota los reintentos, y la plataforma lo recibe por webhook", async () => {
    const arrendador = await e.supabase.usuario("ARRENDADOR");
    const exp = (
      await e.llamar<ExpedienteVista>({
        metodo: "POST",
        ruta: "/v1/expedientes",
        token: arrendador.token,
        cuerpo: { externalPropertyId: "inmueble-idp-caido" },
      })
    ).cuerpo;
    const documento = (
      await e.llamar<DocumentoVista>({
        metodo: "POST",
        ruta: `/v1/expedientes/${exp.id}/documentos`,
        token: arrendador.token,
        formulario: { campos: { tipo: "CEDULA" }, archivo: pdf() },
      })
    ).cuerpo;

    // El trabajo del outbox reintenta con espera exponencial; este último intento agota los reintentos.
    const id = `agotado-${randomUUID()}`;
    await cola(COLA_VALIDACIONES).add(
      "validar-documento",
      { documentoId: documento.id },
      { jobId: id, attempts: 1 },
    );
    expect((await terminado(COLA_VALIDACIONES, id)).estado).toBe("failed");

    const entrega = await e.receptor.esperar("documento.rechazado", documento.id);
    const rechazado = await hasta(async () => {
      const r = await e.llamar<ExpedienteVista>({
        metodo: "GET",
        ruta: `/v1/expedientes/${exp.id}`,
        token: arrendador.token,
      });
      return r.cuerpo.documentos.find((d) => d.estado === "RECHAZADO");
    });
    expect(rechazado.motivoRechazo).toMatch(/^Validación no disponible: /);

    // La otra plataforma responde 500: la entrega queda programada para reintentarse.
    const fallida = await hasta(async () => {
      const trabajo = await cola(COLA_WEBHOOKS).getJob(`${entrega.evento.id}.${suscripcionCaida}`);
      return trabajo && trabajo.attemptsMade >= 1 ? trabajo : undefined;
    });
    expect(await fallida.getState()).toBe("delayed");
    expect(fallida.failedReason).toMatch(/respondió 500/);
  });
});

describe("mensajes que no se reintentan", () => {
  it.each([
    [COLA_RESULTADOS_ORACULO, "resultado-atestacion", { documentoId: "no-es-uuid" }],
    [COLA_RESULTADOS_ORACULO, "resultado-operacion", { operacionId: randomUUID() }],
    [COLA_RESULTADOS_ORACULO, "resultado-desconocido", {}],
    [COLA_EVENTOS, "evento-desconocido", {}],
    [COLA_VALIDACIONES, "validar-documento", {}],
  ])("deja fallido sin reintentos un trabajo inválido en %s (%s)", async (nombreCola, nombre, datos) => {
    const id = randomUUID();
    await cola(nombreCola).add(nombre, datos, { jobId: id, attempts: 5 });
    const { trabajo, estado } = await terminado(nombreCola, id);
    expect(estado).toBe("failed");
    expect(trabajo.attemptsMade).toBe(1);
  });

  it("ignora el resultado del oráculo de un documento desconocido", async () => {
    const id = randomUUID();
    await cola(COLA_RESULTADOS_ORACULO).add(
      "resultado-atestacion",
      {
        id,
        documentoId: randomUUID(),
        estado: "RECHAZADO",
        ocurridoEn: new Date().toISOString(),
        motivo: "TRANSACCION_REVERTIDA",
      },
      { jobId: id },
    );
    const { trabajo, estado } = await terminado(COLA_RESULTADOS_ORACULO, id);
    expect(estado).toBe("completed");
    expect(trabajo.returnvalue).toBe("IGNORADO");
  });

  it("ignora el resultado de una operación del arriendo desconocida", async () => {
    const id = randomUUID();
    await cola(COLA_RESULTADOS_ORACULO).add(
      "resultado-operacion",
      {
        id,
        operacionId: randomUUID(),
        contratoId: randomUUID(),
        operacion: "ACTIVAR",
        estado: "RECHAZADA",
        ocurridoEn: new Date().toISOString(),
        motivo: "DECISION_VENCIDA",
      },
      { jobId: id },
    );
    const { trabajo, estado } = await terminado(COLA_RESULTADOS_ORACULO, id);
    expect(estado).toBe("completed");
    expect(trabajo.returnvalue).toBe("IGNORADO");
  });
});

describe("outbox", () => {
  it("registra el error de una fila que no se puede publicar y la deja pendiente", async () => {
    const id = randomUUID();
    await e.api.prisma.outboxEvento.create({
      data: { id, destino: "cola.inexistente", trabajo: "x", datos: {}, creadoEn: new Date() },
    });
    const fila = await hasta(() =>
      e.api.prisma.outboxEvento.findFirst({ where: { id, intentos: { gte: 1 } } }),
    );
    expect(fila.publicadoEn).toBeNull();
    expect(fila.ultimoError).toBe("Cola desconocida: cola.inexistente");
    await e.api.prisma.outboxEvento.delete({ where: { id } });
  });
});

describe("segundo factor del administrador (ADR 0018)", () => {
  it("exige aal2 para decidir revisiones y revocar atestaciones", async () => {
    const sinMfa = await e.supabase.usuario("ADMIN");
    const conMfa = await e.supabase.usuario("ADMIN", { mfa: true });
    const decidir = (token: string) =>
      e.llamar({
        metodo: "POST",
        ruta: `/v1/validaciones/${randomUUID()}/decision`,
        token,
        cuerpo: { decision: "APROBADO", motivo: "Motivo suficientemente largo" },
        operacion: "decidirRevision",
      });
    const revocar = (token: string) =>
      e.llamar({
        metodo: "POST",
        ruta: `/v1/documentos/${randomUUID()}/revocacion`,
        token,
        cuerpo: { motivo: "Motivo suficientemente largo" },
        operacion: "revocarAtestacion",
      });
    const sinFactor = await decidir(sinMfa.token);
    expect(sinFactor.codigo).toBe(403);
    expect(sinFactor.cuerpo.detail).toMatch(/segundo factor/);
    expect((await revocar(sinMfa.token)).codigo).toBe(403);
    expect((await decidir(conMfa.token)).codigo).toBe(404);
    expect((await revocar(conMfa.token)).codigo).toBe(404);
  });
});
