import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import type { RolGobernanza } from "../../src/domain/principal.js";

export interface Usuario {
  readonly id: string;
  readonly token: string;
}

/**
 * Supabase Auth para las pruebas: publica su JWKS (ES256) y firma tokens de usuario con el rol en
 * `app_metadata.gobernanza_role`, como el hook de la plataforma.
 */
export class SupabaseSimulado {
  private constructor(
    private readonly servidor: Server,
    private readonly clave: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"],
    private readonly kid: string,
    readonly emisor: string,
    readonly jwksUrl: string,
  ) {}

  static async iniciar(): Promise<SupabaseSimulado> {
    const { publicKey, privateKey } = await generateKeyPair("ES256");
    const kid = randomUUID();
    const jwks = JSON.stringify({
      keys: [{ ...(await exportJWK(publicKey)), kid, alg: "ES256", use: "sig" }],
    });
    const servidor = createServer((peticion, respuesta) => {
      if (peticion.url === "/auth/v1/.well-known/jwks.json") {
        respuesta.writeHead(200, { "content-type": "application/json" }).end(jwks);
      } else {
        respuesta.writeHead(404).end();
      }
    });
    await new Promise<void>((listo) => servidor.listen(0, "127.0.0.1", listo));
    const base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/auth/v1`;
    return new SupabaseSimulado(servidor, privateKey, kid, base, `${base}/.well-known/jwks.json`);
  }

  /** Token de un usuario nuevo (o de `id`) con el rol dado; `aal2` si inició sesión con segundo factor. */
  async usuario(
    rol: RolGobernanza | null,
    opciones: { id?: string; mfa?: boolean; emisor?: string } = {},
  ): Promise<Usuario> {
    const id = opciones.id ?? randomUUID();
    const token = await new SignJWT({
      role: "authenticated",
      aal: opciones.mfa ? "aal2" : "aal1",
      app_metadata: rol ? { gobernanza_role: rol } : {},
    })
      .setProtectedHeader({ alg: "ES256", kid: this.kid })
      .setIssuer(opciones.emisor ?? this.emisor)
      .setAudience("authenticated")
      .setSubject(id)
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(this.clave);
    return { id, token };
  }

  cerrar(): Promise<void> {
    return new Promise((listo) => this.servidor.close(() => listo()));
  }
}
