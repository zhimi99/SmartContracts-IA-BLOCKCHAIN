import { describe, expect, it } from "vitest";
import { CABECERA_FIRMA, ErrorFirmaWebhook, verificarWebhook } from "../src/index.js";

const SECRETO = "whsec-de-prueba";
const AHORA = 1_800_000_000_000;
const MARCA = AHORA / 1000;
const EVENTO = {
  id: "0f4b8d2a-6e1c-4a5f-9b3d-7e2a6c0f4b18",
  type: "pago.registrado",
  occurredAt: "2027-01-05T15:04:11Z",
  data: {
    expedienteId: "3b9d2f61-8a4c-4e7b-b1d5-6c0e2a9f7d48",
    contratoId: "5c2e8a10-7b3d-4f6a-9e1c-2d4b6f8a0c35",
  },
};
const CUERPO = JSON.stringify(EVENTO);

/** Firma como la API: `t=<unix>,v1=<HMAC-SHA256(secreto, "t.cuerpo")>`. */
async function firmar(cuerpo: string, marca = MARCA, secreto = SECRETO): Promise<string> {
  const codificador = new TextEncoder();
  const clave = await crypto.subtle.importKey(
    "raw",
    codificador.encode(secreto),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const firma = new Uint8Array(
    await crypto.subtle.sign("HMAC", clave, codificador.encode(`${marca}.${cuerpo}`)),
  );
  return `t=${marca},v1=${Array.from(firma, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

describe("verificación de webhooks", () => {
  it("acepta la firma de la API y devuelve el evento", async () => {
    const firma = await firmar(CUERPO);
    expect(await verificarWebhook({ cuerpo: CUERPO, firma, secreto: SECRETO, ahora: AHORA })).toEqual(EVENTO);
    const bytes = new TextEncoder().encode(CUERPO);
    expect(await verificarWebhook({ cuerpo: bytes, firma, secreto: SECRETO, ahora: AHORA })).toEqual(EVENTO);
    expect(CABECERA_FIRMA).toBe("X-Gobernanza-Signature");
  });

  it("admite varias firmas v1 durante la rotación del secreto", async () => {
    const vieja = await firmar(CUERPO, MARCA, "secreto-anterior");
    const nueva = await firmar(CUERPO);
    const firma = `${vieja}, ${nueva.split(",")[1]}`;
    expect(await verificarWebhook({ cuerpo: CUERPO, firma, secreto: SECRETO, ahora: AHORA })).toEqual(EVENTO);
  });

  it("rechaza un cuerpo alterado, otro secreto o una firma fuera de tolerancia", async () => {
    const firma = await firmar(CUERPO);
    const casos = [
      {
        cuerpo: CUERPO.replace("pago.registrado", "contrato.terminado"),
        firma,
        secreto: SECRETO,
        ahora: AHORA,
      },
      { cuerpo: CUERPO, firma, secreto: "otro", ahora: AHORA },
      { cuerpo: CUERPO, firma, secreto: SECRETO, ahora: AHORA + 301_000 },
      { cuerpo: CUERPO, firma, secreto: SECRETO, ahora: AHORA + 10_000, toleranciaSegundos: 5 },
    ];
    for (const caso of casos) {
      await expect(verificarWebhook(caso)).rejects.toBeInstanceOf(ErrorFirmaWebhook);
    }
    expect(
      await verificarWebhook({ cuerpo: CUERPO, firma, secreto: SECRETO, ahora: AHORA - 299_000 }),
    ).toEqual(EVENTO);
  });

  it("rechaza cabeceras ausentes o mal formadas", async () => {
    for (const firma of [
      undefined,
      null,
      "",
      "t=abc,v1=00",
      `t=${MARCA}`,
      `v1=${"a".repeat(64)}`,
      `t=${MARCA},v1=xyz`,
    ]) {
      await expect(
        verificarWebhook({ cuerpo: CUERPO, firma, secreto: SECRETO, ahora: AHORA }),
      ).rejects.toThrow(/Falta la cabecera X-Gobernanza-Signature/);
    }
  });
});
