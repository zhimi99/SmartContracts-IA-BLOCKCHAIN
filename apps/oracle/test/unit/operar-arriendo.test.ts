import { beforeEach, describe, expect, it } from "vitest";
import type { DependenciasArriendos } from "../../src/application/dependencias.js";
import { OperarArriendo } from "../../src/application/operar-arriendo.js";
import type { Instruccion, SolicitudOperacion } from "../../src/domain/arriendo.js";
import { ConfirmacionPendiente, OperacionEnCurso } from "../../src/domain/errores.js";
import { PoliticaOraculo } from "../../src/domain/politica.js";
import {
  ADMIN,
  AHORA,
  ARRENDADOR,
  bytes32,
  CALENDARIO,
  CONTRATO,
  crear,
  decisionArriendo,
  EMITIDO_EN,
  IDP,
  LedgerArriendosFake,
  operacion,
  PublicadorEnMemoria,
  RepositorioOperacionesEnMemoria,
  uuid,
  VerificadorFake,
} from "../apoyo/dobles.js";

const ACTIVAR: Instruccion = { operacion: "ACTIVAR" };
const pago = (periodo: number, pagadoEn = EMITIDO_EN + 10): Instruccion => ({
  operacion: "REGISTRAR_PAGO",
  periodo,
  pagadoEn,
});

describe("OperarArriendo", () => {
  let ledger: LedgerArriendosFake;
  let repositorio: RepositorioOperacionesEnMemoria;
  let publicador: PublicadorEnMemoria;
  let operar: OperarArriendo;

  beforeEach(() => {
    ledger = new LedgerArriendosFake();
    repositorio = new RepositorioOperacionesEnMemoria();
    publicador = new PublicadorEnMemoria();
    const d: DependenciasArriendos = {
      verificador: new VerificadorFake(),
      politica: new PoliticaOraculo({
        firmantesAutorizados: [IDP],
        administradoresAutorizados: [ADMIN],
        antiguedadMaximaSegundos: 3_600,
        toleranciaFuturoSegundos: 120,
        pagosHabilitados: true,
      }),
      ledger,
      repositorio,
      publicador,
      reloj: { ahora: () => AHORA },
    };
    operar = new OperarArriendo(d);
  });

  const estados = () => repositorio.historial.map((o) => o.estado);
  /** Crea el arriendo `1` del contrato y descarta lo que eso dejó en los dobles. */
  async function conArriendo(): Promise<void> {
    await operar.ejecutar(operacion(crear()));
    ledger.preparadas.length = 0;
    ledger.difundidas.length = 0;
    ledger.consultas.length = 0;
    publicador.operaciones.length = 0;
    repositorio.historial.length = 0;
  }
  const autorizada = (instruccion: Instruccion, cambios: Parameters<typeof decisionArriendo>[0] = {}) =>
    operacion(instruccion, { decisionAdministrador: decisionArriendo(cambios) });

  describe("crear", () => {
    it("registra el arriendo, publica su leaseId y el estado leído en el bloque de la transacción", async () => {
      const solicitud = operacion(crear());
      const resultado = await operar.ejecutar(solicitud);

      expect(resultado).toEqual({
        estado: "EJECUTADA",
        operacionId: solicitud.operacionId,
        contratoId: CONTRATO,
        operacion: "CREAR",
        leaseId: "1",
        txHash: bytes32(0x7001),
        bloque: 200,
        efecto: {},
        arriendo: { estado: "VALIDADO", periodosPagados: 0, deuda: "0" },
      });
      expect(ledger.preparadas).toEqual([{ instruccion: solicitud.instruccion }]);
      expect(ledger.consultas).toEqual([{ leaseId: "1", bloque: 200 }]);
      expect(estados()).toEqual(["PENDIENTE", "CONFIRMADA"]);
      expect(await repositorio.buscarArriendo(CONTRATO)).toEqual({
        contratoId: CONTRATO,
        leaseId: "1",
        calendario: CALENDARIO,
      });
      expect(publicador.operaciones).toEqual([resultado]);
    });

    it("con el mismo operacionId no firma otra transacción: republica el resultado", async () => {
      const solicitud = operacion(crear());
      const primero = await operar.ejecutar(solicitud);
      const segundo = await operar.ejecutar({ ...solicitud, id: uuid() });

      expect(segundo).toEqual(primero);
      expect(ledger.preparadas).toHaveLength(1);
    });

    it("con otro operacionId para el mismo contrato no crea un segundo arriendo", async () => {
      await conArriendo();
      const resultado = await operar.ejecutar(operacion(crear()));

      expect(resultado).toMatchObject({
        estado: "RECHAZADA",
        motivo: "ARRIENDO_YA_REGISTRADO",
        leaseId: "1",
      });
      expect(ledger.preparadas).toHaveLength(0);
    });

    it("rechaza un calendario que no corresponde a los términos", async () => {
      const resultado = await operar.ejecutar(operacion(crear({ calendario: CALENDARIO.slice(1) })));

      expect(resultado).toMatchObject({ estado: "RECHAZADA", motivo: "CALENDARIO_INVALIDO" });
      expect(ledger.preparadas).toHaveLength(0);
      expect(estados()).toEqual(["RECHAZADA"]);
    });

    it("si el contrato rechazaría la transacción, informa su error sin difundir nada", async () => {
      ledger.simulacionRevertida = "MissingPartyAttestation(0x2222222222222222222222222222222222222222)";
      const resultado = await operar.ejecutar(operacion(crear()));

      expect(resultado).toMatchObject({
        estado: "RECHAZADA",
        motivo: "TRANSACCION_REVERTIDA",
        detalle: ledger.simulacionRevertida,
      });
      expect(ledger.difundidas).toHaveLength(0);
    });

    it("un rechazo sin efecto on-chain se evalúa de nuevo con el mismo operacionId", async () => {
      ledger.simulacionRevertida = "InvalidAttestation(0x01)";
      const solicitud = operacion(crear());
      await operar.ejecutar(solicitud);
      const creadaEn = repositorio.historial[0]?.creadaEn;

      ledger.simulacionRevertida = null;
      expect(await operar.ejecutar(solicitud)).toMatchObject({ estado: "EJECUTADA", leaseId: "1" });
      expect(estados()).toEqual(["RECHAZADA", "PENDIENTE", "CONFIRMADA"]);
      expect(repositorio.historial.at(-1)?.creadaEn).toEqual(creadaEn);
    });

    it("el mismo operacionId con otro contenido no toca lo registrado", async () => {
      const solicitud = operacion(crear());
      await operar.ejecutar(solicitud);
      const resultado = await operar.ejecutar({ ...solicitud, instruccion: ACTIVAR });

      expect(resultado).toMatchObject({
        estado: "RECHAZADA",
        motivo: "CONFLICTO_DE_OPERACION",
        operacion: "ACTIVAR",
      });
      expect(estados()).toEqual(["PENDIENTE", "CONFIRMADA"]);
    });

    it("una transacción minada sin el evento LeaseCreated no registra un arriendo", async () => {
      ledger.revertir = true;
      const resultado = await operar.ejecutar(operacion(crear()));

      expect(resultado).toMatchObject({
        estado: "RECHAZADA",
        motivo: "TRANSACCION_REVERTIDA",
        txHash: bytes32(0x7001),
      });
      expect(await repositorio.buscarArriendo(CONTRATO)).toBeNull();
    });
  });

  describe("firma y operaciones sin decisión del administrador", () => {
    it("sin arriendo registrado no hay nada que firmar", async () => {
      const resultado = await operar.ejecutar(operacion({ operacion: "FIRMAR", firma: "0x12" }));

      expect(resultado).toMatchObject({ estado: "RECHAZADA", motivo: "ARRIENDO_NO_ENCONTRADO" });
      expect(ledger.preparadas).toHaveLength(0);
    });

    it("registra la firma de una parte sobre el arriendo del contrato", async () => {
      await conArriendo();
      const firmar = operacion({ operacion: "FIRMAR", firma: "0x12" });
      const resultado = await operar.ejecutar(firmar);

      expect(resultado).toMatchObject({
        estado: "EJECUTADA",
        leaseId: "1",
        efecto: { firmante: ARRENDADOR },
      });
      expect(resultado).not.toHaveProperty("autorizador");
      expect(ledger.preparadas).toEqual([{ instruccion: firmar.instruccion, leaseId: "1" }]);
    });

    it("marca la mora con el vencimiento del calendario del período pendiente", async () => {
      await conArriendo();
      ledger.arriendo = { estado: "ACTIVO", periodosPagados: 1, deuda: "0" };
      const resultado = await operar.ejecutar(operacion({ operacion: "MARCAR_MORA", periodo: 1 }));

      expect(resultado).toMatchObject({ estado: "EJECUTADA", efecto: { periodo: 1 } });
      expect(ledger.preparadas[0]).toMatchObject({ leaseId: "1", venceEn: CALENDARIO[1] });
      expect(repositorio.historial.at(-1)).toMatchObject({ venceEn: CALENDARIO[1] });
    });

    it("la mora no admite decisión del administrador", async () => {
      await conArriendo();
      const resultado = await operar.ejecutar(autorizada({ operacion: "MARCAR_MORA", periodo: 0 }));
      expect(resultado).toMatchObject({ estado: "RECHAZADA", motivo: "DECISION_INVALIDA" });
    });
  });

  describe("operaciones con decisión del administrador", () => {
    beforeEach(conArriendo);

    it("activa con la decisión de un administrador autorizado y publica quién la firmó", async () => {
      const resultado = await operar.ejecutar(autorizada(ACTIVAR));

      expect(resultado).toMatchObject({ estado: "EJECUTADA", operacion: "ACTIVAR", autorizador: ADMIN });
      expect(repositorio.historial.at(-1)).toMatchObject({
        estado: "CONFIRMADA",
        autorizacion: { administrador: ADMIN, motivoHash: bytes32(5) },
      });
    });

    it.each([
      ["sin decisión", operacion(ACTIVAR), "DECISION_REQUERIDA"],
      [
        "firmada por alguien fuera de la lista",
        autorizada(ACTIVAR, { firma: "0xc3" }),
        "ADMINISTRADOR_NO_AUTORIZADO",
      ],
      ["con una firma ilegible", autorizada(ACTIVAR, { firma: "0xbad" }), "DECISION_INVALIDA"],
      ["para otro arriendo", autorizada(ACTIVAR, { leaseId: "2" }), "DECISION_INVALIDA"],
      ["para otros parámetros", autorizada(ACTIVAR, { parametrosHash: bytes32(0xb2) }), "DECISION_INVALIDA"],
      ["vencida", autorizada(ACTIVAR, { decididoEn: EMITIDO_EN - 7_200 }), "DECISION_VENCIDA"],
    ] as [string, SolicitudOperacion, string][])("rechaza la decisión %s", async (_, solicitud, motivo) => {
      const resultado = await operar.ejecutar(solicitud);

      expect(resultado).toMatchObject({ estado: "RECHAZADA", motivo });
      expect(ledger.preparadas).toHaveLength(0);
    });

    it("registra el pago del período pendiente con su vencimiento del calendario", async () => {
      ledger.arriendo = { estado: "ACTIVO", periodosPagados: 0, deuda: "0" };
      const resultado = await operar.ejecutar(autorizada(pago(0)));

      expect(resultado).toMatchObject({ estado: "EJECUTADA", efecto: { periodo: 0, multa: "0" } });
      expect(ledger.consultas[0]).toEqual({ leaseId: "1" });
      expect(ledger.preparadas[0]).toEqual({ instruccion: pago(0), leaseId: "1", venceEn: CALENDARIO[0] });
    });

    it("no registra un período que no es el pendiente on-chain, aunque el anterior se repita", async () => {
      ledger.arriendo = { estado: "ACTIVO", periodosPagados: 1, deuda: "0" };

      for (const periodo of [0, 2, 3]) {
        expect(await operar.ejecutar(autorizada(pago(periodo)))).toMatchObject({
          estado: "RECHAZADA",
          motivo: "PERIODO_NO_PENDIENTE",
        });
      }
      expect(ledger.preparadas).toHaveLength(0);
    });

    it("no registra un pago con fecha futura", async () => {
      const resultado = await operar.ejecutar(autorizada(pago(0, EMITIDO_EN + 3_600)));
      expect(resultado).toMatchObject({ estado: "RECHAZADA", motivo: "FECHA_FUTURA" });
    });

    it("liquida deuda y termina con la decisión del administrador", async () => {
      ledger.arriendo = { estado: "ACTIVO", periodosPagados: 3, deuda: "0" };
      expect(await operar.ejecutar(autorizada({ operacion: "LIQUIDAR_DEUDA", monto: "2500" }))).toMatchObject(
        {
          estado: "EJECUTADA",
          operacion: "LIQUIDAR_DEUDA",
        },
      );

      ledger.arriendo = { estado: "TERMINADO", periodosPagados: 3, deuda: "0" };
      expect(
        await operar.ejecutar(autorizada({ operacion: "TERMINAR", motivo: "FIN_DE_PLAZO" })),
      ).toMatchObject({
        estado: "EJECUTADA",
        efecto: { aArrendador: "0", aArrendatario: "100000" },
        arriendo: { estado: "TERMINADO" },
      });
    });
  });

  describe("transacción en vuelo", () => {
    beforeEach(conArriendo);

    it("al reintentar difunde la misma transacción y no firma otra", async () => {
      ledger.minarAlDifundir = false;
      const solicitud = autorizada(ACTIVAR);
      await expect(operar.ejecutar(solicitud)).rejects.toBeInstanceOf(ConfirmacionPendiente);

      ledger.minarAlDifundir = true;
      expect(await operar.ejecutar(solicitud)).toMatchObject({ estado: "EJECUTADA" });
      expect(ledger.preparadas).toHaveLength(1);
      expect(ledger.difundidas).toEqual([bytes32(0x5002), bytes32(0x5002)]);
    });

    it("otra operación del mismo contrato espera a que la primera se confirme", async () => {
      ledger.minarAlDifundir = false;
      const primera = autorizada(ACTIVAR);
      await expect(operar.ejecutar(primera)).rejects.toBeInstanceOf(ConfirmacionPendiente);

      const firmar = operacion({ operacion: "FIRMAR", firma: "0x12" });
      await expect(operar.ejecutar(firmar)).rejects.toThrow(
        new OperacionEnCurso(CONTRATO, primera.operacionId),
      );
      expect(ledger.preparadas).toHaveLength(1);

      ledger.minarAlDifundir = true;
      await operar.ejecutar(primera);
      expect(await operar.ejecutar(firmar)).toMatchObject({ estado: "EJECUTADA" });
    });

    it("si el nonce se consumió sin recibo, firma y persiste una transacción nueva", async () => {
      ledger.minarAlDifundir = false;
      const solicitud = autorizada(ACTIVAR);
      await expect(operar.ejecutar(solicitud)).rejects.toBeInstanceOf(ConfirmacionPendiente);

      ledger.difusion = "NONCE_CONSUMIDO";
      ledger.minarAlDifundir = true;
      await expect(operar.ejecutar(solicitud)).rejects.toBeInstanceOf(ConfirmacionPendiente);
      expect(repositorio.historial.at(-1)).toMatchObject({ estado: "PENDIENTE", txHash: bytes32(0x7003) });
    });

    it("si al reemplazarla el contrato ya la rechaza, queda rechazada sin efecto on-chain", async () => {
      ledger.minarAlDifundir = false;
      const solicitud = autorizada(ACTIVAR);
      await expect(operar.ejecutar(solicitud)).rejects.toBeInstanceOf(ConfirmacionPendiente);

      ledger.difusion = "NONCE_CONSUMIDO";
      ledger.simulacionRevertida = "InvalidStatus(1, 3)";
      const resultado = await operar.ejecutar(solicitud);

      expect(resultado).toMatchObject({
        estado: "RECHAZADA",
        motivo: "TRANSACCION_REVERTIDA",
        detalle: "InvalidStatus(1, 3)",
      });
      expect(resultado).not.toHaveProperty("txHash");
      expect(await repositorio.buscarEnVuelo(CONTRATO)).toBeNull();
    });
  });
});
