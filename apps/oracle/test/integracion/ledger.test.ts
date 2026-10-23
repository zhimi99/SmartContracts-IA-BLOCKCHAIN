import { decodeAbiParameters, parseAbiParameters } from "viem";
import { afterEach, describe, expect, it } from "vitest";
import { SimulacionRevertida } from "../../src/domain/errores.js";
import { ABI_EAS, ESQUEMA_DOCUMENTO } from "../../src/infrastructure/ledger/abi-eas.js";
import {
  clienteDePrueba,
  clientePublico,
  entorno,
  ledger,
  ORACULO,
  SIN_ROL,
  solicitudFirmada,
} from "./apoyo.js";

describe("LedgerEas sobre anvil con los contratos de gobernanza", () => {
  afterEach(async () => {
    await clienteDePrueba().setAutomine(true);
  });

  it("atesta el documento en EAS con los datos del esquema DocumentoValidado", async () => {
    const { receptor, resultado } = await solicitudFirmada();
    const vencimiento = resultado.emitidoEn + 90 * 86_400;
    const eas = ledger();

    const { txHash, transaccionFirmada } = await eas.prepararAtestacion({ receptor, resultado, vencimiento });
    expect(await eas.difundir(transaccionFirmada)).toBe("ENVIADA");
    const confirmacion = await eas.esperarConfirmacion(txHash);

    expect(confirmacion).toMatchObject({ exitosa: true, easUid: expect.stringMatching(/^0x[0-9a-f]{64}$/) });
    const atestacion = await clientePublico().readContract({
      address: entorno().eas,
      abi: ABI_EAS,
      functionName: "getAttestation",
      args: [confirmacion?.easUid ?? "0x"],
    });
    expect(atestacion).toMatchObject({
      schema: entorno().esquemaDocumento,
      recipient: receptor,
      attester: ORACULO.address,
      expirationTime: BigInt(vencimiento),
      revocable: true,
      revocationTime: 0n,
    });
    expect(decodeAbiParameters(parseAbiParameters(ESQUEMA_DOCUMENTO), atestacion.data)).toEqual([
      resultado.docHash,
      resultado.tipo,
      resultado.score,
      resultado.modelVersion,
    ]);
  });

  it("difundir de nuevo la misma transacción no crea otra atestación", async () => {
    const { receptor, resultado } = await solicitudFirmada();
    const eas = ledger();
    const { txHash, transaccionFirmada } = await eas.prepararAtestacion({
      receptor,
      resultado,
      vencimiento: 0,
    });
    await eas.difundir(transaccionFirmada);
    const primera = await eas.esperarConfirmacion(txHash);

    expect(["YA_CONOCIDA", "NONCE_CONSUMIDO"]).toContain(await eas.difundir(transaccionFirmada));
    expect(await eas.buscarConfirmacion(txHash)).toEqual(primera);
  });

  it("una transacción sin minar no tiene recibo hasta que entra en un bloque", async () => {
    const anvil = clienteDePrueba();
    await anvil.setAutomine(false);
    const { receptor, resultado } = await solicitudFirmada();
    const eas = ledger(ORACULO, 500);
    const { txHash, transaccionFirmada } = await eas.prepararAtestacion({
      receptor,
      resultado,
      vencimiento: 0,
    });

    await eas.difundir(transaccionFirmada);
    expect(await eas.difundir(transaccionFirmada)).toBe("YA_CONOCIDA");
    expect(await eas.esperarConfirmacion(txHash)).toBeNull();
    expect(await eas.buscarConfirmacion(txHash)).toBeNull();

    await anvil.mine({ blocks: 1 });
    expect(await eas.buscarConfirmacion(txHash)).toMatchObject({ exitosa: true });
  });

  it("una cuenta sin el rol ORACLE no puede atestar: el resolver la rechaza en la simulación", async () => {
    const { receptor, resultado } = await solicitudFirmada();
    await expect(
      ledger(SIN_ROL).prepararAtestacion({ receptor, resultado, vencimiento: 0 }),
    ).rejects.toBeInstanceOf(SimulacionRevertida);
  });

  it("revoca una atestación del oráculo y la confirma por el evento Revoked", async () => {
    const { receptor, resultado } = await solicitudFirmada();
    const eas = ledger();
    const atestacion = await eas.prepararAtestacion({ receptor, resultado, vencimiento: 0 });
    await eas.difundir(atestacion.transaccionFirmada);
    const easUid = (await eas.esperarConfirmacion(atestacion.txHash))?.easUid ?? "0x";

    const revocacion = await eas.prepararRevocacion(easUid);
    expect(await eas.difundir(revocacion.transaccionFirmada)).toBe("ENVIADA");

    expect(await eas.esperarConfirmacion(revocacion.txHash)).toMatchObject({ exitosa: true, easUid });
    const leida = await clientePublico().readContract({
      address: entorno().eas,
      abi: ABI_EAS,
      functionName: "getAttestation",
      args: [easUid],
    });
    expect(leida.revocationTime).toBeGreaterThan(0n);
  });

  it("una atestación ya revocada, o de otro atestador, no se puede revocar: la simulación lo detecta", async () => {
    const { receptor, resultado } = await solicitudFirmada();
    const eas = ledger();
    const atestacion = await eas.prepararAtestacion({ receptor, resultado, vencimiento: 0 });
    await eas.difundir(atestacion.transaccionFirmada);
    const easUid = (await eas.esperarConfirmacion(atestacion.txHash))?.easUid ?? "0x";

    await expect(ledger(SIN_ROL).prepararRevocacion(easUid)).rejects.toBeInstanceOf(SimulacionRevertida);
    const revocacion = await eas.prepararRevocacion(easUid);
    await eas.difundir(revocacion.transaccionFirmada);
    await eas.esperarConfirmacion(revocacion.txHash);
    await expect(eas.prepararRevocacion(easUid)).rejects.toBeInstanceOf(SimulacionRevertida);
  });
});
