import type { ErrorOauth as CuerpoErrorOauth, Problema } from "./tipos.js";

/** Error de la API en formato RFC 9457 (`application/problem+json`). */
export class ErrorApi extends Error {
  override readonly name = "ErrorApi";
  readonly status: number;
  readonly tipo: string;
  readonly titulo: string;
  readonly detalle: string | undefined;
  /** Qué parte de la petición no cumple el contrato; solo en errores de validación. */
  readonly errores: readonly string[];
  readonly instancia: string | undefined;

  constructor(readonly problema: Problema) {
    super(problema.detail ? `${problema.title}: ${problema.detail}` : problema.title);
    this.status = problema.status;
    this.tipo = problema.type;
    this.titulo = problema.title;
    this.detalle = problema.detail;
    this.errores = problema.errores ?? [];
    this.instancia = problema.instance;
  }

  /** Construye el error desde la respuesta; si el cuerpo no es un problema RFC 9457, lo describe con el estado HTTP. */
  static desde(respuesta: Response, cuerpo: unknown): ErrorApi {
    if (esProblema(cuerpo)) return new ErrorApi(cuerpo);
    return new ErrorApi({
      type: "about:blank",
      title: respuesta.statusText || `HTTP ${respuesta.status}`,
      status: respuesta.status,
      ...(typeof cuerpo === "string" && cuerpo ? { detail: cuerpo } : {}),
    });
  }
}

/** Error de `POST /v1/oauth/token`, que sigue RFC 6749 y no RFC 9457. */
export class ErrorOauth extends Error {
  override readonly name = "ErrorOauth";
  readonly codigo: string;

  constructor(
    readonly status: number,
    cuerpo: Partial<CuerpoErrorOauth>,
  ) {
    const codigo = cuerpo.error ?? `http_${status}`;
    super(cuerpo.error_description ? `${codigo}: ${cuerpo.error_description}` : codigo);
    this.codigo = codigo;
  }
}

function esProblema(cuerpo: unknown): cuerpo is Problema {
  if (typeof cuerpo !== "object" || cuerpo === null) return false;
  const { type, title, status } = cuerpo as Record<string, unknown>;
  return typeof type === "string" && typeof title === "string" && typeof status === "number";
}
