import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Hex } from "../domain/modelos.js";
import type { GeneradorIds, Huellas, Reloj } from "../domain/puertos.js";

export class RelojSistema implements Reloj {
  ahora(): Date {
    return new Date();
  }
}

export class GeneradorAleatorio implements GeneradorIds {
  uuid(): string {
    return randomUUID();
  }

  secreto(): string {
    return `whsec_${randomBytes(32).toString("base64url")}`;
  }
}

/** Huellas SHA-256 (ADR 0018). */
export class HuellasSha256 implements Huellas {
  sha256(datos: Uint8Array): Hex {
    return `0x${createHash("sha256").update(datos).digest("hex")}`;
  }

  sal(): Hex {
    return `0x${randomBytes(32).toString("hex")}`;
  }

  huella(sha256: Hex, sal: Hex): Hex {
    const contenido = Buffer.concat([Buffer.from(sal.slice(2), "hex"), Buffer.from(sha256.slice(2), "hex")]);
    return `0x${createHash("sha256").update(contenido).digest("hex")}`;
  }
}
