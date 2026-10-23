import { Inject, Injectable } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Conflicto, SolicitudInvalida } from "../../domain/errores.js";
import { actor, type Principal } from "../../domain/principal.js";
import type { Reloj } from "../../domain/puertos.js";
import { RepositorioIdempotencia } from "../persistencia/idempotencia.js";
import { aProblema, IdempotenciaReutilizada } from "./problemas.js";

export const RELOJ = Symbol("Reloj");

/**
 * `Idempotency-Key` obligatoria en todo `POST` (ADR 0017). La misma clave con la misma petición devuelve la
 * respuesta guardada, incluso un error del dominio; con otra petición responde 422 y, mientras la primera
 * sigue en curso, 409. Un error inesperado no se guarda, para que el cliente pueda reintentar.
 */
@Injectable()
export class Idempotencia {
  constructor(
    @Inject(RepositorioIdempotencia) private readonly repositorio: RepositorioIdempotencia,
    @Inject(RELOJ) private readonly reloj: Reloj,
  ) {}

  async ejecutar<T>(
    principal: Principal,
    peticion: FastifyRequest,
    respuesta: FastifyReply,
    huella: string,
    codigo: number,
    accion: () => Promise<T>,
  ): Promise<T> {
    const clave = peticion.headers["idempotency-key"];
    if (typeof clave !== "string" || clave.length === 0 || clave.length > 128) {
      throw new SolicitudInvalida("Falta la cabecera Idempotency-Key (hasta 128 caracteres)");
    }
    const quien = actor(principal);
    const ruta = peticion.routeOptions.url ?? peticion.url;
    const reserva = await this.repositorio.reservar(
      quien,
      clave,
      { metodo: peticion.method, ruta: `${ruta} ${peticion.url}`, huella },
      this.reloj.ahora(),
    );
    switch (reserva.tipo) {
      case "en-curso":
        throw new Conflicto("Una petición con esta Idempotency-Key sigue en curso");
      case "distinta":
        throw new IdempotenciaReutilizada("La Idempotency-Key ya se usó con otra petición");
      case "repetida": {
        const { codigo: guardado, cuerpo } = reserva.respuesta;
        void respuesta.status(guardado).header("idempotent-replayed", "true");
        if (guardado >= 400) void respuesta.type("application/problem+json");
        return cuerpo as T;
      }
      case "nueva":
        break;
    }
    try {
      const resultado = await accion();
      await this.repositorio.completar(quien, clave, { codigo, cuerpo: resultado });
      void respuesta.status(codigo);
      return resultado;
    } catch (error) {
      const problema = aProblema(error);
      if (problema) {
        await this.repositorio.completar(quien, clave, { codigo: problema.status, cuerpo: problema });
      } else {
        await this.repositorio.liberar(quien, clave);
      }
      throw error;
    }
  }
}
