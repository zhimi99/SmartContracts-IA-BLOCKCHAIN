import { Prisma, type PrismaClient } from "./prisma/client.js";

export interface RespuestaGuardada {
  readonly codigo: number;
  readonly cuerpo: unknown;
}

export type Reserva =
  | { readonly tipo: "nueva" }
  | { readonly tipo: "en-curso" }
  | { readonly tipo: "distinta" }
  | { readonly tipo: "repetida"; readonly respuesta: RespuestaGuardada };

/** Respuestas guardadas por `Idempotency-Key` (ADR 0017), con alcance por principal. */
export class RepositorioIdempotencia {
  constructor(private readonly prisma: PrismaClient) {}

  async reservar(
    principal: string,
    clave: string,
    peticion: { metodo: string; ruta: string; huella: string },
    ahora: Date,
  ): Promise<Reserva> {
    try {
      await this.prisma.idempotencia.create({
        data: { principal, clave, ...peticion, estado: "EN_CURSO", creadaEn: ahora },
      });
      return { tipo: "nueva" };
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
    }
    const previa = await this.prisma.idempotencia.findUnique({
      where: { principal_clave: { principal, clave } },
    });
    if (!previa) return this.reservar(principal, clave, peticion, ahora);
    if (
      previa.huella !== peticion.huella ||
      previa.ruta !== peticion.ruta ||
      previa.metodo !== peticion.metodo
    ) {
      return { tipo: "distinta" };
    }
    if (previa.estado === "EN_CURSO" || previa.codigo === null) return { tipo: "en-curso" };
    return { tipo: "repetida", respuesta: { codigo: previa.codigo, cuerpo: previa.respuesta } };
  }

  async completar(principal: string, clave: string, respuesta: RespuestaGuardada): Promise<void> {
    await this.prisma.idempotencia.update({
      where: { principal_clave: { principal, clave } },
      data: {
        estado: "COMPLETADA",
        codigo: respuesta.codigo,
        respuesta: (respuesta.cuerpo ?? null) as Prisma.InputJsonValue,
      },
    });
  }

  /** Un error inesperado no se guarda: el cliente puede reintentar con la misma clave. */
  async liberar(principal: string, clave: string): Promise<void> {
    await this.prisma.idempotencia.deleteMany({ where: { principal, clave, estado: "EN_CURSO" } });
  }
}
