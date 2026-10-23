import { beforeEach, describe, expect, it } from "vitest";
import { AtestarDocumento } from "../../src/application/atestar-documento.js";
import type { DependenciasOraculo } from "../../src/application/dependencias.js";
import { RevocarAtestacion } from "../../src/application/revocar-atestacion.js";
import { ConfirmacionPendiente } from "../../src/domain/errores.js";
import { PoliticaOraculo } from "../../src/domain/politica.js";
import {
  ADMIN,
  AHORA,
  bytes32,
  IDP,
  LedgerFake,
  PRIMER_UID,
  PublicadorEnMemoria,
  RepositorioEnMemoria,
  revocacion,
  solicitud,
  VerificadorFake,
} from "../apoyo/dobles.js";

describe("RevocarAtestacion", () => {
  let ledger: LedgerFake;
  let repositorio: RepositorioEnMemoria;
  let publicador: PublicadorEnMemoria;
  let atestar: AtestarDocumento;
  let revocar: RevocarAtestacion;

  beforeEach(async () => {
    ledger = new LedgerFake();
    repositorio = new RepositorioEnMemoria();
    publicador = new PublicadorEnMemoria();
    const d: DependenciasOraculo = {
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
      reloj: { ahora: () => AHORA },
    };
    atestar = new AtestarDocumento(d);
    revocar = new RevocarAtestacion(d);
    await atestar.ejecutar(solicitud());
  });

  const estados = () => repositorio.historial.map((a) => a.estado);

  it("revoca la atestación y publica la transacción y quién la firmó", async () => {
    const resultado = await revocar.ejecutar(revocacion());

    expect(resultado).toMatchObject({
      estado: "REVOCADO",
      easUid: PRIMER_UID,
      txHash: bytes32(0x7002),
      revocador: ADMIN,
    });
    expect(ledger.revocaciones).toEqual([PRIMER_UID]);
    expect(estados()).toEqual(["PENDIENTE", "CONFIRMADA", "REVOCANDO", "REVOCADA"]);
    expect(repositorio.historial.at(-1)).toMatchObject({
      txHash: bytes32(0x7001),
      revocacion: { revocador: ADMIN, motivoHash: bytes32(4), txHash: bytes32(0x7002) },
    });
  });

  it("una revocación repetida no vuelve a escribir: republica el resultado", async () => {
    const primera = await revocar.ejecutar(revocacion());
    const segunda = await revocar.ejecutar(revocacion({ id: "otro-mensaje" }));

    expect(segunda).toEqual(primera);
    expect(ledger.revocaciones).toHaveLength(1);
  });

  it("al reintentar difunde la misma transacción revoke", async () => {
    ledger.minarAlDifundir = false;
    await expect(revocar.ejecutar(revocacion())).rejects.toBeInstanceOf(ConfirmacionPendiente);

    ledger.minarAlDifundir = true;
    expect((await revocar.ejecutar(revocacion())).estado).toBe("REVOCADO");
    expect(ledger.revocaciones).toHaveLength(1);
  });

  it("si el nonce se consumió con otra transacción, firma otra revocación", async () => {
    ledger.minarAlDifundir = false;
    await expect(revocar.ejecutar(revocacion())).rejects.toBeInstanceOf(ConfirmacionPendiente);

    ledger.difusion = "NONCE_CONSUMIDO";
    ledger.minarAlDifundir = true;
    await expect(revocar.ejecutar(revocacion())).rejects.toBeInstanceOf(ConfirmacionPendiente);
    expect(ledger.revocaciones).toHaveLength(2);

    ledger.difusion = "ENVIADA";
    expect(await revocar.ejecutar(revocacion())).toMatchObject({
      estado: "REVOCADO",
      txHash: bytes32(0x7003),
    });
  });

  it.each([
    ["ATESTACION_NO_ENCONTRADA", revocacion({ documentoId: "otro-documento" })],
    ["ATESTACION_NO_ENCONTRADA", revocacion({ easUid: bytes32(0xe999) })],
    ["FIRMA_INVALIDA", revocacion({ firma: "0xbad" })],
    ["ADMINISTRADOR_NO_AUTORIZADO", revocacion({ firma: "0xf1" })],
    ["DECISION_INVALIDA", revocacion({ docHash: bytes32(9) })],
  ] as const)("rechaza con %s sin tocar la atestación", async (motivo, s) => {
    expect(await revocar.ejecutar(s)).toMatchObject({ estado: "REVOCACION_RECHAZADA", motivo });
    expect(ledger.revocaciones).toEqual([]);
    expect(estados()).toEqual(["PENDIENTE", "CONFIRMADA"]);
  });

  it("no revoca una atestación que no llegó a confirmarse", async () => {
    await atestar.ejecutar(solicitud({ documentoId: "d2", firma: "0xf2" }));
    expect(await revocar.ejecutar(revocacion({ documentoId: "d2" }))).toMatchObject({
      motivo: "ATESTACION_NO_ENCONTRADA",
    });
  });

  it("si el contrato rechazaría la revocación, no la envía", async () => {
    ledger.simulacionRevertida = true;
    expect(await revocar.ejecutar(revocacion())).toMatchObject({
      estado: "REVOCACION_RECHAZADA",
      motivo: "TRANSACCION_REVERTIDA",
    });
    expect(ledger.difundidas).toHaveLength(1);
  });

  it("si la revocación revierte on-chain, la atestación sigue vigente", async () => {
    ledger.revertir = true;
    const resultado = await revocar.ejecutar(revocacion());

    expect(resultado).toMatchObject({ estado: "REVOCACION_RECHAZADA", motivo: "TRANSACCION_REVERTIDA" });
    expect(estados()).toEqual(["PENDIENTE", "CONFIRMADA", "REVOCANDO", "CONFIRMADA"]);
    expect(await repositorio.buscar(revocacion().documentoId)).not.toHaveProperty("revocacion");
  });

  it("una atestación revocada se informa como revocada si la API vuelve a pedirla", async () => {
    await revocar.ejecutar(revocacion());
    expect(await atestar.ejecutar(solicitud({ id: "otra-vez" }))).toMatchObject({ estado: "REVOCADO" });
  });

  it("mientras se revoca, la atestación sigue vigente para la API", async () => {
    ledger.minarAlDifundir = false;
    await expect(revocar.ejecutar(revocacion())).rejects.toBeInstanceOf(ConfirmacionPendiente);
    expect(await atestar.ejecutar(solicitud({ id: "otra-vez" }))).toMatchObject({
      estado: "ATESTADO",
      easUid: PRIMER_UID,
    });
  });

  it("propaga los errores transitorios del RPC para que la cola reintente", async () => {
    ledger.prepararRevocacion = async () => {
      throw new Error("ECONNREFUSED");
    };
    await expect(revocar.ejecutar(revocacion())).rejects.toThrow("ECONNREFUSED");
    expect(estados()).toEqual(["PENDIENTE", "CONFIRMADA"]);
  });
});
