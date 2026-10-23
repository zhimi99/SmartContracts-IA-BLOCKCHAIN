import vector from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.atestar-documento.json" with {
  type: "json",
};
import { decodeAbiParameters, parseAbiParameters } from "viem";
import { describe, expect, it } from "vitest";
import { FirmaInvalida } from "../../src/domain/errores.js";
import { aMensajeResultado, aSolicitud, MensajeInvalido } from "../../src/infrastructure/cola/mensajes.js";
import { VerificadorEip712 } from "../../src/infrastructure/firma/verificador-eip712.js";
import { ESQUEMA_DOCUMENTO } from "../../src/infrastructure/ledger/abi-eas.js";
import { codificarDocumento } from "../../src/infrastructure/ledger/ledger-eas.js";

describe("vector compartido con el motor IDP (Python)", () => {
  it("el oráculo recupera el mismo firmante que firmó el IDP", async () => {
    const solicitud = aSolicitud(vector);
    const firmante = await new VerificadorEip712(1337).recuperarFirmante(
      solicitud.resultado,
      solicitud.firma,
    );
    expect(firmante).toBe(vector.firmante);
  });

  it("con otra cadena o un campo alterado la firma ya no es del IDP", async () => {
    const solicitud = aSolicitud(vector);
    const verificador = new VerificadorEip712(1337);
    expect(
      await new VerificadorEip712(31337).recuperarFirmante(solicitud.resultado, solicitud.firma),
    ).not.toBe(vector.firmante);
    expect(
      await verificador.recuperarFirmante({ ...solicitud.resultado, score: 9999 }, solicitud.firma),
    ).not.toBe(vector.firmante);
  });

  it("una firma malformada es FirmaInvalida", async () => {
    const { resultado } = aSolicitud(vector);
    await expect(new VerificadorEip712(1337).recuperarFirmante(resultado, "0x1234")).rejects.toBeInstanceOf(
      FirmaInvalida,
    );
  });
});

describe("mensajes internos", () => {
  it("normaliza los hex a minúsculas y conserva el resto", () => {
    const mayusculas = {
      ...vector,
      resultado: { ...vector.resultado, docHash: vector.resultado.docHash.toUpperCase().replace("0X", "0x") },
    };
    const solicitud = aSolicitud(mayusculas);
    expect(solicitud.resultado.docHash).toBe(vector.resultado.docHash);
    expect(solicitud.receptor).toBe(vector.receptor);
  });

  it("rechaza lo que no cumple el contrato", () => {
    expect(() => aSolicitud({ ...vector, resultado: { ...vector.resultado, decision: 7 } })).toThrow(
      MensajeInvalido,
    );
    expect(() => aSolicitud({})).toThrow(MensajeInvalido);
  });

  it("publica resultados que cumplen oraculo.resultado-atestacion", () => {
    const ahora = new Date("2027-01-15T12:00:04Z");
    const atestado = aMensajeResultado(
      {
        estado: "ATESTADO",
        documentoId: vector.documentoId,
        easUid: `0x${"1".repeat(64)}`,
        txHash: `0x${"2".repeat(64)}`,
        bloque: 7,
        receptor: vector.receptor as `0x${string}`,
      },
      ahora,
    );
    expect(atestado).toMatchObject({ estado: "ATESTADO", ocurridoEn: "2027-01-15T12:00:04.000Z" });
    expect(() =>
      aMensajeResultado(
        { estado: "RECHAZADO", documentoId: "no-es-uuid", motivo: "FIRMA_INVALIDA", detalle: "" },
        ahora,
      ),
    ).toThrow(MensajeInvalido);
  });
});

describe("datos de la atestación", () => {
  it("se codifican según el esquema DocumentoValidado", () => {
    const { resultado } = aSolicitud(vector);
    const [docHash, tipo, score, modelVersion] = decodeAbiParameters(
      parseAbiParameters(ESQUEMA_DOCUMENTO),
      codificarDocumento(resultado),
    );
    expect({ docHash, tipo, score, modelVersion }).toEqual({
      docHash: resultado.docHash,
      tipo: 1,
      score: 9512,
      modelVersion: resultado.modelVersion,
    });
  });
});
