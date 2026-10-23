import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { Cifrador, ProveedorClaves } from "../../domain/puertos.js";

const VERSION = 1;
const IV = 12;
const ETIQUETA = 16;

/**
 * AES-256-GCM con el contexto como dato asociado (ADR 0018). Formato: versión (1 byte) ‖ IV (12) ‖ etiqueta
 * (16) ‖ cifrado. Descifrar con otra clave, otro contexto o un byte alterado falla.
 */
export class CifradorAesGcm implements Cifrador {
  cifrar(clave: Uint8Array, datos: Uint8Array, contexto: string): Uint8Array {
    const iv = randomBytes(IV);
    const cifrador = createCipheriv("aes-256-gcm", clave, iv);
    cifrador.setAAD(Buffer.from(contexto, "utf8"));
    const cifrado = Buffer.concat([cifrador.update(datos), cifrador.final()]);
    return Buffer.concat([Buffer.of(VERSION), iv, cifrador.getAuthTag(), cifrado]);
  }

  descifrar(clave: Uint8Array, cifrado: Uint8Array, contexto: string): Uint8Array {
    const datos = Buffer.from(cifrado);
    if (datos.length < 1 + IV + ETIQUETA || datos[0] !== VERSION) {
      throw new Error("Cifrado con formato desconocido");
    }
    const descifrador = createDecipheriv("aes-256-gcm", clave, datos.subarray(1, 1 + IV));
    descifrador.setAAD(Buffer.from(contexto, "utf8"));
    descifrador.setAuthTag(datos.subarray(1 + IV, 1 + IV + ETIQUETA));
    return Buffer.concat([descifrador.update(datos.subarray(1 + IV + ETIQUETA)), descifrador.final()]);
  }
}

/**
 * Clave maestra local (`API_CLAVE_MAESTRA`) que envuelve las claves de datos de cada expediente. En
 * producción la reemplaza un adaptador de Vault Transit o de un KMS con el mismo puerto.
 */
export class ProveedorClavesLocal implements ProveedorClaves {
  private readonly cifrador = new CifradorAesGcm();

  constructor(private readonly maestra: Uint8Array) {
    if (maestra.byteLength !== 32) throw new Error("La clave maestra debe tener 32 bytes");
  }

  async nuevaClaveDeDatos(): Promise<{ clave: Uint8Array; envuelta: Uint8Array }> {
    const clave = randomBytes(32);
    return { clave, envuelta: this.cifrador.cifrar(this.maestra, clave, "clave-de-datos") };
  }

  async abrirClaveDeDatos(envuelta: Uint8Array): Promise<Uint8Array> {
    return this.cifrador.descifrar(this.maestra, envuelta, "clave-de-datos");
  }

  async proteger(secreto: Uint8Array, contexto: string): Promise<Uint8Array> {
    return this.cifrador.cifrar(this.maestra, secreto, `secreto:${contexto}`);
  }

  async revelar(protegido: Uint8Array, contexto: string): Promise<Uint8Array> {
    return this.cifrador.descifrar(this.maestra, protegido, `secreto:${contexto}`);
  }
}
