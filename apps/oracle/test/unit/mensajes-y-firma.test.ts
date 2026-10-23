import vector from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.atestar-documento.json" with {
  type: "json",
};
import vectorRevision from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.atestar-documento.revision.json" with {
  type: "json",
};
import vectorRevocacion from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.revocar-atestacion.json" with {
  type: "json",
};
import { decodeAbiParameters, parseAbiParameters } from "viem";
import { describe, expect, it } from "vitest";
import { FirmaInvalida } from "../../src/domain/errores.js";
import {
  aMensajeResultado,
  aSolicitud,
  aSolicitudRevocacion,
  MensajeInvalido,
} from "../../src/infrastructure/cola/mensajes.js";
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

describe("ejemplos firmados por el administrador (ADR 0015)", () => {
  const verificador = new VerificadorEip712(1337);

  it("la decisión de revisión es del administrador y está atada al resultado firmado por el IDP", async () => {
    const solicitud = aSolicitud(vectorRevision);
    const decision = solicitud.decisionAdministrador;
    if (!decision) throw new Error("el ejemplo debe traer la decisión");

    expect(await verificador.recuperarFirmante(solicitud.resultado, solicitud.firma)).toBe(vector.firmante);
    expect(await verificador.recuperarRevisor(decision)).toBe(vectorRevision.decisionAdministrador.firmante);
    expect(verificador.digestResultado(solicitud.resultado)).toBe(decision.resultadoDigest);
    expect(verificador.digestResultado({ ...solicitud.resultado, score: 9999 })).not.toBe(
      decision.resultadoDigest,
    );
  });

  it("la revocación es del administrador y deja de serlo si cambia el documento", async () => {
    const revocacion = aSolicitudRevocacion(vectorRevocacion);
    expect(await verificador.recuperarRevocador(revocacion)).toBe(vectorRevocacion.firmante);
    expect(
      await verificador.recuperarRevocador({
        ...revocacion,
        docHash: aSolicitud(vectorRevision).resultado.docHash,
      }),
    ).not.toBe(vectorRevocacion.firmante);
  });

  it("una firma malformada del administrador es FirmaInvalida", async () => {
    const revocacion = aSolicitudRevocacion(vectorRevocacion);
    await expect(verificador.recuperarRevocador({ ...revocacion, firma: "0x12" })).rejects.toBeInstanceOf(
      FirmaInvalida,
    );
    const { decisionAdministrador } = aSolicitud(vectorRevision);
    if (!decisionAdministrador) throw new Error("el ejemplo debe traer la decisión");
    await expect(
      verificador.recuperarRevisor({ ...decisionAdministrador, firma: "0x12" }),
    ).rejects.toBeInstanceOf(FirmaInvalida);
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

  it("normaliza también la decisión del administrador y la revocación", () => {
    const decision = vectorRevision.decisionAdministrador;
    const solicitud = aSolicitud({
      ...vectorRevision,
      decisionAdministrador: {
        ...decision,
        motivoHash: decision.motivoHash.toUpperCase().replace("0X", "0x"),
      },
    });
    expect(solicitud.decisionAdministrador?.motivoHash).toBe(decision.motivoHash);
    expect(solicitud.decisionAdministrador).not.toHaveProperty("firmante");

    const revocacion = aSolicitudRevocacion({
      ...vectorRevocacion,
      easUid: vectorRevocacion.easUid.toUpperCase().replace("0X", "0x"),
    });
    expect(revocacion.easUid).toBe(vectorRevocacion.easUid);
    expect(revocacion).not.toHaveProperty("firmante");
    expect(() => aSolicitudRevocacion({ ...vectorRevocacion, firma: undefined })).toThrow(MensajeInvalido);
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
    expect(
      aMensajeResultado(
        {
          estado: "REVOCADO",
          documentoId: vector.documentoId,
          easUid: `0x${"1".repeat(64)}`,
          txHash: `0x${"3".repeat(64)}`,
          bloque: 9,
          revocador: vectorRevocacion.firmante as `0x${string}`,
        },
        ahora,
      ),
    ).toMatchObject({ estado: "REVOCADO", revocador: vectorRevocacion.firmante });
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
