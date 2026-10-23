import type { Almacen } from "../../domain/puertos.js";

/**
 * Supabase Storage por su API REST, con la clave de servicio del módulo. El bucket debe ser privado: los
 * objetos ya llegan cifrados, pero ni siquiera el cifrado se expone.
 */
export class AlmacenSupabase implements Almacen {
  private readonly base: string;

  constructor(
    url: string,
    private readonly claveServicio: string,
    private readonly bucket: string,
    private readonly http: typeof fetch = fetch,
  ) {
    this.base = `${url.replace(/\/$/, "")}/storage/v1/object`;
  }

  async guardar(clave: string, datos: Uint8Array): Promise<void> {
    // x-upsert: un reintento del mismo documento escribe el mismo objeto.
    await this.pedir("POST", `${this.bucket}/${clave}`, new Uint8Array(datos), {
      "content-type": "application/octet-stream",
      "x-upsert": "true",
    });
  }

  async leer(clave: string): Promise<Uint8Array> {
    const respuesta = await this.pedir("GET", `authenticated/${this.bucket}/${clave}`);
    return new Uint8Array(await respuesta.arrayBuffer());
  }

  async borrar(clave: string): Promise<void> {
    await this.pedir("DELETE", this.bucket, JSON.stringify({ prefixes: [clave] }), {
      "content-type": "application/json",
    });
  }

  private async pedir(
    metodo: string,
    ruta: string,
    cuerpo?: Uint8Array | string,
    cabeceras: Record<string, string> = {},
  ): Promise<Response> {
    const respuesta = await this.http(`${this.base}/${ruta}`, {
      method: metodo,
      headers: { authorization: `Bearer ${this.claveServicio}`, apikey: this.claveServicio, ...cabeceras },
      ...(cuerpo === undefined ? {} : { body: cuerpo }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!respuesta.ok) {
      throw new Error(`Supabase Storage respondió ${respuesta.status} a ${metodo} ${ruta}`);
    }
    return respuesta;
  }
}
