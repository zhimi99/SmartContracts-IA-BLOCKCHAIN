import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import type { Almacen } from "../../domain/puertos.js";

/** Almacén en disco para desarrollo y pruebas. Los archivos llegan ya cifrados. */
export class AlmacenDisco implements Almacen {
  private readonly raiz: string;

  constructor(directorio: string) {
    this.raiz = resolve(directorio);
  }

  async guardar(clave: string, datos: Uint8Array): Promise<void> {
    const ruta = this.ruta(clave);
    await mkdir(dirname(ruta), { recursive: true });
    await writeFile(ruta, datos);
  }

  async leer(clave: string): Promise<Uint8Array> {
    return readFile(this.ruta(clave));
  }

  async borrar(clave: string): Promise<void> {
    await rm(this.ruta(clave), { force: true });
  }

  /** Impide que una clave con `..` escape del directorio raíz. */
  private ruta(clave: string): string {
    const ruta = resolve(join(this.raiz, clave));
    if (!ruta.startsWith(this.raiz + sep)) throw new Error(`Clave de almacenamiento inválida: ${clave}`);
    return ruta;
  }
}
