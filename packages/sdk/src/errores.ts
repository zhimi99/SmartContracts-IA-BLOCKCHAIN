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
  /**
   * Segundos que pide esperar `Retry-After` antes de reintentar: llega con el 429 del límite de peticiones y con el
   * 503 del cortacircuitos del API Gateway (ADR 0020).
   */
  readonly reintentarEnSegundos: number | undefined;

  constructor(
    readonly problema: Problema,
    reintentarEnSegundos?: number,
  ) {
    super(problema.detail ? `${problema.title}: ${problema.detail}` : problema.title);
    this.status = problema.status;
    this.tipo = problema.type;
    this.titulo = problema.title;
    this.detalle = problema.detail;
    this.errores = problema.errores ?? [];
    this.instancia = problema.instance;
    this.reintentarEnSegundos = reintentarEnSegundos;
  }

  /** Construye el error desde la respuesta; si el cuerpo no es un problema RFC 9457, lo describe con el estado HTTP. */
  static desde(respuesta: Response, cuerpo: unknown): ErrorApi {
    const reintentar = segundosDeEspera(respuesta.headers.get("Retry-After"));
    if (esProblema(cuerpo)) return new ErrorApi(cuerpo, reintentar);
    return new ErrorApi(
      {
        type: "about:blank",
        title: respuesta.statusText || `HTTP ${respuesta.status}`,
        status: respuesta.status,
        ...(typeof cuerpo === "string" && cuerpo ? { detail: cuerpo } : {}),
      },
      reintentar,
    );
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

/** `Retry-After` en segundos (RFC 9110, sección 10.2.3); una fecha HTTP se convierte en los segundos que faltan. */
function segundosDeEspera(valor: string | null): number | undefined {
  if (!valor) return undefined;
  if (/^\d+$/.test(valor.trim())) return Number(valor.trim());
  const fecha = Date.parse(valor);
  return Number.isNaN(fecha) ? undefined : Math.max(0, Math.ceil((fecha - Date.now()) / 1000));
}

function esProblema(cuerpo: unknown): cuerpo is Problema {
  if (typeof cuerpo !== "object" || cuerpo === null) return false;
  const { type, title, status } = cuerpo as Record<string, unknown>;
  return typeof type === "string" && typeof title === "string" && typeof status === "number";
}
