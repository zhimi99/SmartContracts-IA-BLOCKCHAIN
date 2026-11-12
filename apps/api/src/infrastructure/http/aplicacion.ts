import "reflect-metadata";
import multipart from "@fastify/multipart";
import { Module } from "@nestjs/common";
import { APP_GUARD, NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import type { Logger } from "pino";
import type { Reloj } from "../../domain/puertos.js";
import { ServicioTokens } from "../auth/tokens.js";
import { RepositorioIdempotencia } from "../persistencia/idempotencia.js";
import { GuardiaAutenticacion } from "./autenticacion.js";
import {
  CASOS,
  type CasosHttp,
  ControladorCatalogo,
  ControladorContratos,
  ControladorDocumentos,
  ControladorExpedientes,
  ControladorOauth,
  ControladorSalud,
} from "./controladores.js";
import { Idempotencia, RELOJ } from "./idempotencia.js";
import { FiltroProblemas } from "./problemas.js";

export interface PiezasHttp {
  readonly casos: CasosHttp;
  readonly tokens: ServicioTokens;
  readonly idempotencia: RepositorioIdempotencia;
  readonly reloj: Reloj;
  readonly registro: Logger;
  /** Tamaño máximo del archivo en `multipart/form-data`, en bytes. */
  readonly tamanoMaximoArchivo: number;
}

/**
 * NestJS sobre Fastify como adaptador HTTP (ADR 0017): recibe los casos de uso ya construidos por el
 * contenedor y los expone con la autenticación, la idempotencia y los errores RFC 9457.
 */
export async function crearAplicacionHttp(piezas: PiezasHttp): Promise<NestFastifyApplication> {
  @Module({
    controllers: [
      ControladorExpedientes,
      ControladorDocumentos,
      ControladorContratos,
      ControladorCatalogo,
      ControladorOauth,
      ControladorSalud,
    ],
    providers: [
      { provide: CASOS, useValue: piezas.casos },
      { provide: ServicioTokens, useValue: piezas.tokens },
      { provide: RepositorioIdempotencia, useValue: piezas.idempotencia },
      { provide: RELOJ, useValue: piezas.reloj },
      Idempotencia,
      { provide: APP_GUARD, useClass: GuardiaAutenticacion },
    ],
  })
  class ModuloApi {}

  const app = await NestFactory.create<NestFastifyApplication>(
    ModuloApi,
    new FastifyAdapter({ trustProxy: true, bodyLimit: 1024 * 1024 }),
    { logger: false },
  );
  app.useGlobalFilters(new FiltroProblemas(piezas.registro));
  await app.register(multipart, {
    limits: { fileSize: piezas.tamanoMaximoArchivo, files: 1, fields: 5, fieldSize: 1024 },
  });
  await app.init();
  return app;
}
