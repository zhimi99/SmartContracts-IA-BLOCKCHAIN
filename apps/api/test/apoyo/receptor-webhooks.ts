import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { EventoDominio } from "../../src/domain/modelos.js";
import { hasta } from "./esperar.js";

export interface EntregaRecibida {
  readonly cabeceras: IncomingHttpHeaders;
  readonly cuerpo: string;
  readonly evento: EventoDominio;
}

/** Backend de la plataforma que recibe los webhooks. */
export class ReceptorWebhooks {
  readonly entregas: EntregaRecibida[] = [];

  private constructor(
    private readonly servidor: Server,
    readonly url: string,
  ) {}

  static async iniciar(): Promise<ReceptorWebhooks> {
    let receptor: ReceptorWebhooks | undefined;
    const servidor = createServer((peticion, respuesta) => {
      const partes: Buffer[] = [];
      peticion.on("data", (parte: Buffer) => partes.push(parte));
      peticion.on("end", () => {
        const cuerpo = Buffer.concat(partes).toString("utf8");
        receptor?.entregas.push({
          cabeceras: peticion.headers,
          cuerpo,
          evento: JSON.parse(cuerpo) as EventoDominio,
        });
        respuesta.writeHead(204).end();
      });
    });
    await new Promise<void>((listo) => servidor.listen(0, "127.0.0.1", listo));
    receptor = new ReceptorWebhooks(
      servidor,
      `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/webhooks/gobernanza`,
    );
    return receptor;
  }

  /** Espera la entrega de un evento de ese tipo, para ese documento, expediente o contrato. */
  esperar(tipo: EventoDominio["type"], id: string, ms?: number): Promise<EntregaRecibida> {
    return hasta(async () => this.de(tipo, id)[0], { ms, descripcion: `webhook ${tipo} de ${id}` });
  }

  /** Las entregas ya recibidas de ese tipo para ese documento, expediente o contrato. */
  de(tipo: EventoDominio["type"], id: string): EntregaRecibida[] {
    const { entregas } = this;
    return entregas.filter(
      ({ evento: { type, data } }) =>
        type === tipo && (data.documentoId === id || data.expedienteId === id || data.contratoId === id),
    );
  }

  cerrar(): Promise<void> {
    return new Promise((listo) => this.servidor.close(() => listo()));
  }
}
