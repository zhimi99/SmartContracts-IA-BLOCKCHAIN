import {
  type CodigoTipoDocumento,
  Decision,
  type Direccion,
  type Rechazo,
  type SolicitudAtestacion,
  TipoDocumento,
} from "./modelos.js";

const DIA = 86_400;
const DIRECCION_CERO = /^0x0{40}$/;

/** Días de vigencia de la atestación desde la validación; 0 = sin vencimiento. */
export const VIGENCIA_POR_DEFECTO: Readonly<Record<CodigoTipoDocumento, number>> = {
  [TipoDocumento.CEDULA]: 365,
  [TipoDocumento.CONTRATO_ARRIENDO]: 365,
  [TipoDocumento.ROL_DE_PAGOS]: 90,
  [TipoDocumento.CERTIFICADO_PROPIEDAD]: 90,
  [TipoDocumento.PLANILLA_SERVICIOS]: 90,
};

export interface ConfiguracionPolitica {
  /** Direcciones del motor IDP cuyas firmas se aceptan. */
  readonly firmantesAutorizados: readonly Direccion[];
  /** Antigüedad máxima de un resultado al atestarlo. */
  readonly antiguedadMaximaSegundos: number;
  /** Desfase de reloj tolerado para resultados emitidos "en el futuro". */
  readonly toleranciaFuturoSegundos: number;
  readonly vigenciaDias?: Partial<Record<CodigoTipoDocumento, number>>;
}

/**
 * Reglas que decide el oráculo antes de escribir on-chain (ADR 0008 y 0014). La firma la verifica un
 * adaptador; aquí solo se evalúa quién firmó y qué se firmó.
 */
export class PoliticaOraculo {
  private readonly firmantes: ReadonlySet<string>;
  private readonly vigencia: Readonly<Record<CodigoTipoDocumento, number>>;

  constructor(private readonly config: ConfiguracionPolitica) {
    if (config.firmantesAutorizados.length === 0)
      throw new Error("La política requiere al menos un firmante");
    this.firmantes = new Set(config.firmantesAutorizados.map((d) => d.toLowerCase()));
    this.vigencia = { ...VIGENCIA_POR_DEFECTO, ...config.vigenciaDias };
  }

  evaluar(solicitud: SolicitudAtestacion, firmante: Direccion, ahora: Date): Rechazo | null {
    const { resultado, receptor } = solicitud;
    const segundos = Math.floor(ahora.getTime() / 1000);

    if (!this.firmantes.has(firmante.toLowerCase())) {
      return {
        motivo: "FIRMANTE_NO_AUTORIZADO",
        detalle: `${firmante} no está en la lista de firmantes del IDP`,
      };
    }
    if (resultado.decision !== Decision.APROBADO) {
      return {
        motivo: "DECISION_NO_APROBADA",
        detalle: `Solo se atestan resultados APROBADO; la decisión fue ${resultado.decision}`,
      };
    }
    if (resultado.emitidoEn > segundos + this.config.toleranciaFuturoSegundos) {
      return {
        motivo: "RESULTADO_FUTURO",
        detalle: `emitidoEn ${resultado.emitidoEn} es posterior a ${segundos}`,
      };
    }
    if (segundos - resultado.emitidoEn > this.config.antiguedadMaximaSegundos) {
      return {
        motivo: "RESULTADO_VENCIDO",
        detalle: `El resultado tiene ${segundos - resultado.emitidoEn} s; el máximo es ${this.config.antiguedadMaximaSegundos} s`,
      };
    }
    if (DIRECCION_CERO.test(receptor)) {
      return { motivo: "RECEPTOR_INVALIDO", detalle: "El receptor no puede ser la dirección cero" };
    }
    return null;
  }

  /** `expirationTime` de la atestación en segundos Unix (0 = sin vencimiento). */
  vencimiento(solicitud: SolicitudAtestacion): number {
    const dias = this.vigencia[solicitud.resultado.tipo];
    return dias === 0 ? 0 : solicitud.resultado.emitidoEn + dias * DIA;
  }
}
