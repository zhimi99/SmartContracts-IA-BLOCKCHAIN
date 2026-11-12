import { createHash, randomBytes } from "node:crypto";
import multipart from "@fastify/multipart";
import Fastify, { type FastifyInstance } from "fastify";
import { keccak256, stringToHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  CODIGO_DECISION,
  CODIGO_TIPO,
  type DecisionIa,
  type Hex,
  type TipoDocumento,
} from "../../src/domain/modelos.js";
import { TIPOS_RESULTADO } from "../../src/infrastructure/custodia/custodia-hkdf.js";

/** Cuenta del vector de prueba del IDP (`services/idp/tests/unit/test_vector_oraculo.py`). */
export const CUENTA_IDP = privateKeyToAccount(keccak256(stringToHex("gobernanza/vector-de-prueba/idp")));
export const TOKEN_IDP = "token-de-servicio-del-idp-de-pruebas";
export const VERSION_MODELO = "idp-simulado-v1";

/**
 * Marcas en el contenido del archivo que eligen la respuesta del IDP simulado. Sin marca, el documento se
 * aprueba.
 */
export const MARCA = {
  revision: "[REVISION]",
  rechazo: "[RECHAZO]",
  noProcesable: "[NO_PROCESABLE]",
  huellaAjena: "[HUELLA_AJENA]",
} as const;

export interface PeticionIdp {
  readonly tipo: TipoDocumento;
  readonly sal: Hex;
  readonly sha256: Hex;
  readonly mime: string;
  readonly nombreDeclarado?: string;
  readonly identificacionDeclarada?: string;
}

type Formulario = Partial<
  Record<"tipo" | "sal" | "nombreDeclarado" | "identificacionDeclarada", { value: string }> &
    Record<"archivo", { mimetype: string; toBuffer(): Promise<Buffer> }>
>;

/**
 * `POST /v1/validaciones` del motor IDP (`services/idp`) sin modelos: calcula la huella con la sal de la API
 * (ADR 0018) y firma el `ResultadoValidacion` EIP-712 como lo hace el IDP real.
 */
export class IdpSimulado {
  readonly peticiones: PeticionIdp[] = [];

  private constructor(
    private readonly servidor: FastifyInstance,
    readonly url: string,
  ) {}

  static async iniciar(chainId: number): Promise<IdpSimulado> {
    const servidor = Fastify();
    await servidor.register(multipart, { attachFieldsToBody: true });
    let idp: IdpSimulado | undefined;
    servidor.post("/v1/validaciones", async (peticion, respuesta) => {
      if (peticion.headers.authorization !== `Bearer ${TOKEN_IDP}`) {
        return respuesta.status(401).send({ detail: "Token de servicio inválido" });
      }
      const f = peticion.body as Formulario;
      const tipo = f.tipo?.value as TipoDocumento | undefined;
      const sal = f.sal?.value as Hex | undefined;
      if (!tipo || !sal || !f.archivo) return respuesta.status(400).send({ detail: "Formulario incompleto" });
      const archivo = await f.archivo.toBuffer();
      const sha256 = `0x${createHash("sha256").update(archivo).digest("hex")}` as Hex;
      idp?.peticiones.push({
        tipo,
        sal,
        sha256,
        mime: f.archivo.mimetype,
        ...(f.nombreDeclarado ? { nombreDeclarado: f.nombreDeclarado.value } : {}),
        ...(f.identificacionDeclarada ? { identificacionDeclarada: f.identificacionDeclarada.value } : {}),
      });
      const contenido = archivo.toString("latin1");
      if (contenido.includes(MARCA.noProcesable)) {
        return respuesta.status(422).send({ detail: "Documento ilegible" });
      }
      const decision: DecisionIa = contenido.includes(MARCA.revision)
        ? "REVISION_HUMANA"
        : contenido.includes(MARCA.rechazo)
          ? "RECHAZADO"
          : "APROBADO";
      const docHash = contenido.includes(MARCA.huellaAjena)
        ? (`0x${randomBytes(32).toString("hex")}` as Hex)
        : huella(sal, archivo);
      return firmar(chainId, tipo, decision, docHash);
    });
    const direccion = await servidor.listen({ port: 0, host: "127.0.0.1" });
    idp = new IdpSimulado(servidor, direccion);
    return idp;
  }

  cerrar(): Promise<void> {
    return this.servidor.close();
  }
}

export function huella(sal: Hex, archivo: Uint8Array): Hex {
  const sha = createHash("sha256").update(archivo).digest();
  return `0x${createHash("sha256")
    .update(Buffer.concat([Buffer.from(sal.slice(2), "hex"), sha]))
    .digest("hex")}`;
}

async function firmar(chainId: number, tipo: TipoDocumento, decision: DecisionIa, docHash: Hex) {
  const emitidoEn = Math.floor(Date.now() / 1000);
  const score = decision === "APROBADO" ? 9_500 : decision === "REVISION_HUMANA" ? 7_000 : 2_000;
  const mensaje = {
    docHash,
    tipo: CODIGO_TIPO[tipo],
    score,
    modelVersion: stringToHex(VERSION_MODELO, { size: 32 }),
    decision: CODIGO_DECISION[decision],
    emitidoEn,
  };
  const firma = await CUENTA_IDP.signTypedData({
    domain: { name: "GobernanzaIDP", version: "1", chainId },
    types: TIPOS_RESULTADO,
    primaryType: "ResultadoValidacion",
    message: { ...mensaje, emitidoEn: BigInt(emitidoEn) },
  });
  return {
    tipo,
    decision,
    score: score / 10_000,
    hallazgos:
      decision === "APROBADO"
        ? []
        : [{ campo: "nombre", severidad: "ADVERTENCIA", mensaje: "El nombre no coincide", confianza: 0.6 }],
    // El rol de pagos trae el ingreso neto con coma decimal, como lo leería el VLM: alimenta el puntaje BEMANI.
    camposExtraidos:
      tipo === "ROL_DE_PAGOS"
        ? { nombre: "Persona de Prueba", identificacion: null, ingresoNeto: "1.500,00" }
        : { nombre: "Persona de Prueba", identificacion: null },
    modelVersion: VERSION_MODELO,
    docHash,
    emitidoEn: new Date(emitidoEn * 1000).toISOString(),
    firma,
    firmante: CUENTA_IDP.address,
    mensajeFirmado: mensaje,
  };
}
