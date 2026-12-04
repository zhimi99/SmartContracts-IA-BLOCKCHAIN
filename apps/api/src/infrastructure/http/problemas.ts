import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException } from "@nestjs/common";
import type { FastifyReply } from "fastify";
import type { Logger } from "pino";
import {
  ArchivoDemasiadoGrande,
  Conflicto,
  DocumentoNoProcesable,
  type ErrorDominio,
  NoAutenticado,
  NoEncontrado,
  PagosDeshabilitados,
  Prohibido,
  SolicitudInvalida,
  TipoDeArchivoNoSoportado,
} from "../../domain/errores.js";

/** Problema RFC 9457 (`application/problem+json`). */
export interface Problema {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly detail?: string;
  readonly instance?: string;
  readonly errores?: readonly string[];
}

/** La petición no cumple el contrato OpenAPI. */
export class PeticionFueraDeContrato extends SolicitudInvalida {
  constructor(readonly errores: readonly string[]) {
    super("La petición no cumple el contrato");
  }
}

/** Se repitió una `Idempotency-Key` con otra petición. */
export class IdempotenciaReutilizada extends Conflicto {}

const BASE = "https://gobernanza.smartuz.net/problemas";

const POR_CLASE: readonly [abstract new (...a: never[]) => ErrorDominio, number, string, string][] = [
  [IdempotenciaReutilizada, 422, "idempotencia-reutilizada", "Idempotency-Key reutilizada"],
  [NoEncontrado, 404, "no-encontrado", "Recurso no encontrado"],
  [NoAutenticado, 401, "no-autenticado", "Autenticación requerida"],
  [Prohibido, 403, "prohibido", "Acción no permitida"],
  [PagosDeshabilitados, 409, "pagos-deshabilitados", "Módulo de pagos deshabilitado"],
  [Conflicto, 409, "conflicto", "Conflicto con el estado del recurso"],
  [ArchivoDemasiadoGrande, 413, "archivo-demasiado-grande", "Archivo demasiado grande"],
  [TipoDeArchivoNoSoportado, 415, "tipo-no-soportado", "Tipo de archivo no soportado"],
  [DocumentoNoProcesable, 422, "documento-no-procesable", "Documento no procesable"],
  [SolicitudInvalida, 400, "solicitud-invalida", "Solicitud inválida"],
];

/** Traduce un error a un problema; `null` si es inesperado (500). */
export function aProblema(error: unknown): Problema | null {
  for (const [clase, status, slug, title] of POR_CLASE) {
    if (error instanceof clase) {
      return {
        type: `${BASE}/${slug}`,
        title,
        status,
        detail: error.message,
        ...(error instanceof PeticionFueraDeContrato ? { errores: error.errores } : {}),
      };
    }
  }
  if (error instanceof HttpException) {
    return { type: "about:blank", title: error.name, status: error.getStatus(), detail: error.message };
  }
  // Errores de Fastify y sus plugins (cuerpo mal formado, archivo grande): traen su código HTTP.
  const codigo = (error as { statusCode?: unknown } | null)?.statusCode;
  if (typeof codigo === "number" && codigo >= 400 && codigo < 500) {
    return {
      type: "about:blank",
      title: "Solicitud rechazada",
      status: codigo,
      detail: (error as Error).message,
    };
  }
  return null;
}

@Catch()
export class FiltroProblemas implements ExceptionFilter {
  constructor(private readonly registro: Logger) {}

  catch(error: unknown, host: ArgumentsHost): void {
    const contexto = host.switchToHttp();
    const respuesta = contexto.getResponse<FastifyReply>();
    const instancia = contexto.getRequest<{ url: string }>().url;
    const problema = aProblema(error) ?? {
      type: "about:blank",
      title: "Error interno",
      status: 500,
      detail: "Ocurrió un error inesperado",
    };
    if (problema.status >= 500) this.registro.error({ err: error, instancia }, "error no controlado");
    void respuesta
      .status(problema.status)
      .type("application/problem+json")
      .send({ ...problema, instance: instancia.split("?")[0] });
  }
}
