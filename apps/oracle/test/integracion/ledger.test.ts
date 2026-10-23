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
});
