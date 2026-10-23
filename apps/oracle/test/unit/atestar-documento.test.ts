import { beforeEach, describe, expect, it } from "vitest";
import { AtestarDocumento } from "../../src/application/atestar-documento.js";
import { ConfirmacionPendiente } from "../../src/domain/errores.js";
import { Decision } from "../../src/domain/modelos.js";
import { PoliticaOraculo } from "../../src/domain/politica.js";
import {
  ADMIN,
  AHORA,
  bytes32,
  IDP,
  LedgerFake,
  PublicadorEnMemoria,
  RECEPTOR,
  RepositorioEnMemoria,
  revision,
  solicitud,
  VerificadorFake,
} from "../apoyo/dobles.js";

describe("AtestarDocumento", () => {
  let ledger: LedgerFake;
  let repositorio: RepositorioEnMemoria;
  let publicador: PublicadorEnMemoria;
  let caso: AtestarDocumento;
  let ahora: Date;

  beforeEach(() => {
    ahora = AHORA;
    ledger = new LedgerFake();
    repositorio = new RepositorioEnMemoria();
    publicador = new PublicadorEnMemoria();
    caso = new AtestarDocumento({
      verificador: new VerificadorFake(),
      politica: new PoliticaOraculo({
        firmantesAutorizados: [IDP],
        administradoresAutorizados: [ADMIN],
        antiguedadMaximaSegundos: 3_600,
        toleranciaFuturoSegundos: 120,
      }),
      ledger,
      repositorio,
      publicador,
      reloj: { ahora: () => ahora },
    });
  });

  it("atesta un resultado aprobado y publica la prueba on-chain", async () => {
    const resultado = await caso.ejecutar(solicitud());

    expect(resultado).toMatchObject({ estado: "ATESTADO", receptor: RECEPTOR, bloque: 100 });
    expect(publicador.publicados).toEqual([resultado]);
    expect(ledger.preparadas).toHaveLength(1);
    expect(repositorio.historial.map((a) => a.estado)).toEqual(["PENDIENTE", "CONFIRMADA"]);
  });

  it("persiste la transacción firmada antes de difundirla", async () => {
    ledger.minarAlDifundir = false;
    await expect(caso.ejecutar(solicitud())).rejects.toBeInstanceOf(ConfirmacionPendiente);

    const [pendiente] = repositorio.historial;
    expect(pendiente).toMatchObject({ estado: "PENDIENTE" });
    expect(ledger.difundidas).toEqual([
      pendiente && "transaccionFirmada" in pendiente && pendiente.transaccionFirmada,
    ]);
    expect(publicador.publicados).toEqual([]);
  });

  it("al reintentar difunde la misma transacción y no crea otra atestación", async () => {
    ledger.minarAlDifundir = false;
    await expect(caso.ejecutar(solicitud())).rejects.toBeInstanceOf(ConfirmacionPendiente);

    ledger.minarAlDifundir = true;
    const resultado = await caso.ejecutar(solicitud());

    expect(resultado.estado).toBe("ATESTADO");
    expect(ledger.preparadas).toHaveLength(1);
    expect(new Set(ledger.difundidas).size).toBe(1);
  });

  it("si el nonce se consumió con otra transacción, firma una nueva y la difunde", async () => {
    ledger.minarAlDifundir = false;
    await expect(caso.ejecutar(solicitud())).rejects.toBeInstanceOf(ConfirmacionPendiente);

    ledger.difusion = "NONCE_CONSUMIDO";
    ledger.minarAlDifundir = true;
    const reintento = caso.ejecutar(solicitud());
    await expect(reintento).rejects.toBeInstanceOf(ConfirmacionPendiente);
    expect(ledger.preparadas).toHaveLength(2);

    ledger.difusion = "ENVIADA";
    expect((await caso.ejecutar(solicitud())).estado).toBe("ATESTADO");
    expect(ledger.preparadas).toHaveLength(2);
  });

  it("si el nonce se consumió porque la transacción ya se minó, solo confirma", async () => {
    await caso.ejecutar(solicitud());
    // Simula una caída justo después de minarse, antes de guardar la confirmación: la fila sigue PENDIENTE.
    const pendiente = repositorio.historial[0];
    if (pendiente?.estado !== "PENDIENTE") throw new Error("se esperaba la fila PENDIENTE");
    await repositorio.guardar(pendiente);
    ledger.difusion = "NONCE_CONSUMIDO";

    const resultado = await caso.ejecutar(solicitud());

    expect(resultado).toMatchObject({ estado: "ATESTADO", txHash: pendiente.txHash });
    expect(ledger.preparadas).toHaveLength(1);
  });

  it("un documento ya atestado no se vuelve a escribir: republica el resultado", async () => {
    const primero = await caso.ejecutar(solicitud());
    const segundo = await caso.ejecutar(solicitud({ id: "otro-mensaje" }));

    expect(segundo).toEqual(primero);
    expect(ledger.preparadas).toHaveLength(1);
    expect(publicador.publicados).toEqual([primero, primero]);
  });

  it("rechaza sin tocar la cadena si la firma no es del IDP o es ilegible", async () => {
    expect(await caso.ejecutar(solicitud({ firma: "0xf2" }))).toMatchObject({
      motivo: "FIRMANTE_NO_AUTORIZADO",
    });
    expect(await caso.ejecutar(solicitud({ documentoId: "d2", firma: "0xbad" }))).toMatchObject({
      motivo: "FIRMA_INVALIDA",
    });
    expect(ledger.preparadas).toHaveLength(0);
  });

  it("no atesta un resultado en revisión humana sin la decisión del administrador", async () => {
    const resultado = await caso.ejecutar(solicitud({ resultado: { decision: Decision.REVISION_HUMANA } }));
    expect(resultado).toMatchObject({ estado: "RECHAZADO", motivo: "REVISION_SIN_DECISION" });
    expect(repositorio.historial.map((a) => a.estado)).toEqual(["RECHAZADA"]);
    expect(ledger.preparadas).toEqual([]);
  });

  it("atesta un caso aprobado por un administrador y publica quién lo revisó", async () => {
    const resultado = await caso.ejecutar(revision());

    expect(resultado).toMatchObject({ estado: "ATESTADO", revisor: ADMIN });
    expect(repositorio.historial.map((a) => [a.estado, a.revision])).toEqual([
      ["PENDIENTE", { revisor: ADMIN, motivoHash: bytes32(3) }],
      ["CONFIRMADA", { revisor: ADMIN, motivoHash: bytes32(3) }],
    ]);
  });

  it("una firma ilegible del administrador es una decisión inválida", async () => {
    expect(await caso.ejecutar(revision({ firma: "0xbad" }))).toMatchObject({
      estado: "RECHAZADO",
      motivo: "DECISION_INVALIDA",
    });
  });

  it("un rechazo sin efecto en la cadena se vuelve a evaluar con la solicitud siguiente", async () => {
    const sinDecision = solicitud({ resultado: { decision: Decision.REVISION_HUMANA, score: 7800 } });
    expect((await caso.ejecutar(sinDecision)).estado).toBe("RECHAZADO");

    ahora = new Date(AHORA.getTime() + 10_000);
    const resultado = await caso.ejecutar(revision({}, { id: "con-decision" }));

    expect(resultado).toMatchObject({ estado: "ATESTADO", revisor: ADMIN });
    expect(repositorio.historial.map((a) => a.estado)).toEqual(["RECHAZADA", "PENDIENTE", "CONFIRMADA"]);
    expect(repositorio.historial.at(-1)).toMatchObject({ creadaEn: AHORA, actualizadaEn: ahora });
  });

  it("un mismo documentoId con otro archivo es un conflicto y no altera lo registrado", async () => {
    await caso.ejecutar(solicitud());
    const conflicto = await caso.ejecutar(solicitud({ resultado: { docHash: `0x${"ab".repeat(32)}` } }));

    expect(conflicto).toMatchObject({ estado: "RECHAZADO", motivo: "CONFLICTO_DE_DOCUMENTO" });
    expect((await repositorio.buscar(solicitud().documentoId))?.estado).toBe("CONFIRMADA");
  });

  it("si el contrato rechazaría la transacción, no la envía", async () => {
    ledger.simulacionRevertida = true;
    expect(await caso.ejecutar(solicitud())).toMatchObject({ motivo: "TRANSACCION_REVERTIDA" });
    expect(ledger.difundidas).toEqual([]);
  });

  it("una transacción que revierte on-chain queda rechazada con su hash", async () => {
    ledger.revertir = true;
    const resultado = await caso.ejecutar(solicitud());

    expect(resultado).toMatchObject({ estado: "RECHAZADO", motivo: "TRANSACCION_REVERTIDA" });
    expect(repositorio.historial.at(-1)).toMatchObject({ estado: "RECHAZADA", txHash: expect.any(String) });
  });

  it("propaga los errores transitorios del RPC para que la cola reintente", async () => {
    ledger.prepararAtestacion = async () => {
      throw new Error("ECONNREFUSED");
    };
    await expect(caso.ejecutar(solicitud())).rejects.toThrow("ECONNREFUSED");
    expect(repositorio.historial).toEqual([]);
    expect(publicador.publicados).toEqual([]);
  });

  it("pasa a EAS el receptor, el resultado y el vencimiento de la política", async () => {
    await caso.ejecutar(solicitud());
    expect(ledger.preparadas[0]).toEqual({
      receptor: RECEPTOR,
      resultado: solicitud().resultado,
      vencimiento: solicitud().resultado.emitidoEn + 365 * 86_400,
    });
  });
});
