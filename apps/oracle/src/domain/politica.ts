import {
  type Arriendo,
  esOperacionDePago,
  type RechazoOperacion,
  requiereDecision,
  type SolicitudOperacion,
  type TerminosArriendo,
} from "./arriendo.js";
import {
  type AtestacionConfirmada,
  type CodigoTipoDocumento,
  Decision,
  type Direccion,
  type Hex,
  type Rechazo,
  type SolicitudAtestacion,
  type SolicitudRevocacion,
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

export const PLAZO_REVISION_POR_DEFECTO = 30 * DIA;

export interface ConfiguracionPolitica {
  /** Direcciones del motor IDP cuyas firmas se aceptan. */
  readonly firmantesAutorizados: readonly Direccion[];
  /** Cuentas custodiadas de los administradores que pueden decidir revisiones y revocar (ADR 0015). */
  readonly administradoresAutorizados?: readonly Direccion[];
  /** Antigüedad máxima de un resultado aprobado, o de una decisión del administrador, al ejecutarla. */
  readonly antiguedadMaximaSegundos: number;
  /** Desfase de reloj tolerado para mensajes emitidos "en el futuro". */
  readonly toleranciaFuturoSegundos: number;
  /** Antigüedad máxima de un resultado en revisión humana, que espera la decisión de una persona. */
  readonly plazoRevisionSegundos?: number;
  readonly vigenciaDias?: Partial<Record<CodigoTipoDocumento, number>>;
  /**
   * Módulo de pagos (ADR 0030): pagos, mora y multas. Apagado por defecto: el oráculo solo registra documentos
   * validados y el ciclo de vida de cada contrato aprobado.
   */
  readonly pagosHabilitados?: boolean;
}

/** Lo que el oráculo comprobó criptográficamente antes de aplicar la política. */
export interface Firmantes {
  readonly idp: Direccion;
  /** Firmante de la decisión del administrador y digest EIP-712 del resultado que firmó el IDP. */
  readonly revision?: { readonly administrador: Direccion; readonly resultadoDigest: Hex };
}

/** Lo que el oráculo resolvió antes de evaluar una operación del arriendo (ADR 0016). */
export interface ContextoOperacion {
  /** Arriendo del contrato, si ya se creó. */
  readonly arriendo: Arriendo | null;
  /** Firmante de la decisión del administrador y hash de los parámetros de la instrucción. */
  readonly decision?: { readonly administrador: Direccion; readonly parametrosHash: Hex };
  /** `paidPeriods` on-chain; solo para pagos y mora. */
  readonly periodosPagados?: number;
}

type MotivoActo = "ADMINISTRADOR_NO_AUTORIZADO" | "DECISION_INVALIDA" | "DECISION_VENCIDA";

/**
 * Reglas que decide el oráculo antes de escribir on-chain (ADR 0008, 0014, 0015 y 0016). Las firmas las
 * verifica un adaptador; aquí solo se evalúa quién firmó y qué se firmó.
 */
export class PoliticaOraculo {
  private readonly firmantes: ReadonlySet<string>;
  private readonly administradores: ReadonlySet<string>;
  private readonly vigencia: Readonly<Record<CodigoTipoDocumento, number>>;
  private readonly plazoRevision: number;

  constructor(private readonly config: ConfiguracionPolitica) {
    if (config.firmantesAutorizados.length === 0)
      throw new Error("La política requiere al menos un firmante");
    this.firmantes = conjunto(config.firmantesAutorizados);
    this.administradores = conjunto(config.administradoresAutorizados ?? []);
    this.vigencia = { ...VIGENCIA_POR_DEFECTO, ...config.vigenciaDias };
    this.plazoRevision = config.plazoRevisionSegundos ?? PLAZO_REVISION_POR_DEFECTO;
  }

  evaluar(solicitud: SolicitudAtestacion, firmantes: Firmantes, ahora: Date): Rechazo | null {
    const { resultado, receptor } = solicitud;
    const segundos = enSegundos(ahora);

    if (!this.firmantes.has(firmantes.idp.toLowerCase())) {
      return {
        motivo: "FIRMANTE_NO_AUTORIZADO",
        detalle: `${firmantes.idp} no está en la lista de firmantes del IDP`,
      };
    }
    if (resultado.emitidoEn > segundos + this.config.toleranciaFuturoSegundos) {
      return {
        motivo: "RESULTADO_FUTURO",
        detalle: `emitidoEn ${resultado.emitidoEn} es posterior a ${segundos}`,
      };
    }
    if (DIRECCION_CERO.test(receptor)) {
      return { motivo: "RECEPTOR_INVALIDO", detalle: "El receptor no puede ser la dirección cero" };
    }

    switch (resultado.decision) {
      case Decision.APROBADO:
        if (solicitud.decisionAdministrador) {
          return {
            motivo: "DECISION_INVALIDA",
            detalle: "El resultado no está en revisión humana: no admite decisión del administrador",
          };
        }
        return this.antiguedad(resultado.emitidoEn, segundos, this.config.antiguedadMaximaSegundos);
      case Decision.REVISION_HUMANA:
        return this.evaluarRevision(solicitud, firmantes, segundos);
      default:
        return {
          motivo: "DECISION_NO_APROBADA",
          detalle: `Solo se atestan resultados aprobados; la decisión del IDP fue ${resultado.decision}`,
        };
    }
  }

  /** Revocación de una atestación vigente; el caso de uso ya comprobó que existe y que es esa. */
  evaluarRevocacion(
    solicitud: SolicitudRevocacion,
    administrador: Direccion,
    atestacion: AtestacionConfirmada,
    ahora: Date,
  ): Rechazo | null {
    const rechazo = this.acto(administrador, solicitud.decididoEn, enSegundos(ahora));
    if (rechazo) return rechazo;
    if (atestacion.docHash !== solicitud.docHash) {
      return {
        motivo: "DECISION_INVALIDA",
        detalle: `La revocación es para docHash ${solicitud.docHash} y la atestación es de ${atestacion.docHash}`,
      };
    }
    return null;
  }

  /**
   * Operación del arriendo. El contrato verifica sus propias reglas al simular la transacción; aquí se evalúa lo
   * que él no puede ver: quién la autorizó, el calendario y qué período está pendiente.
   */
  evaluarOperacion(
    solicitud: SolicitudOperacion,
    contexto: ContextoOperacion,
    ahora: Date,
  ): RechazoOperacion | null {
    const { instruccion } = solicitud;
    const { arriendo } = contexto;
    const segundos = enSegundos(ahora);

    if (esOperacionDePago(instruccion) && !this.config.pagosHabilitados) {
      return {
        motivo: "PAGOS_DESHABILITADOS",
        detalle: `${instruccion.operacion} es del módulo de pagos, que está deshabilitado (ORACULO_PAGOS_HABILITADOS)`,
      };
    }

    if (!requiereDecision(instruccion) && solicitud.decisionAdministrador) {
      return {
        motivo: "DECISION_INVALIDA",
        detalle: `${instruccion.operacion} no admite decisión del administrador`,
      };
    }
    if (instruccion.operacion === "CREAR") {
      if (arriendo) {
        return {
          motivo: "ARRIENDO_YA_REGISTRADO",
          detalle: `El contrato ya tiene el arriendo ${arriendo.leaseId}`,
        };
      }
      return validarCalendario(instruccion.terminos, instruccion.calendario);
    }
    if (!arriendo) {
      return {
        motivo: "ARRIENDO_NO_ENCONTRADO",
        detalle: "El contrato no tiene un arriendo registrado on-chain",
      };
    }
    if (requiereDecision(instruccion)) {
      const rechazo = this.evaluarDecision(solicitud, contexto, arriendo, segundos);
      if (rechazo) return rechazo;
    }

    switch (instruccion.operacion) {
      case "REGISTRAR_PAGO":
        if (instruccion.pagadoEn > segundos + this.config.toleranciaFuturoSegundos) {
          return {
            motivo: "FECHA_FUTURA",
            detalle: `pagadoEn ${instruccion.pagadoEn} es posterior a ${segundos}`,
          };
        }
        return periodoPendiente(instruccion.periodo, arriendo, contexto.periodosPagados);
      case "MARCAR_MORA":
        return periodoPendiente(instruccion.periodo, arriendo, contexto.periodosPagados);
      default:
        return null;
    }
  }

  /** `expirationTime` de la atestación en segundos Unix (0 = sin vencimiento). */
  vencimiento(solicitud: SolicitudAtestacion): number {
    const dias = this.vigencia[solicitud.resultado.tipo];
    return dias === 0 ? 0 : solicitud.resultado.emitidoEn + dias * DIA;
  }

  private evaluarRevision(
    solicitud: SolicitudAtestacion,
    { revision }: Firmantes,
    segundos: number,
  ): Rechazo | null {
    const { decisionAdministrador: decision, resultado } = solicitud;
    if (!decision) {
      return {
        motivo: "REVISION_SIN_DECISION",
        detalle: "El resultado está en revisión humana y no trae la decisión firmada de un administrador",
      };
    }
    if (!revision) {
      return { motivo: "DECISION_INVALIDA", detalle: "No se verificó la firma de la decisión" };
    }
    const rechazo = this.acto(revision.administrador, decision.decididoEn, segundos);
    if (rechazo) return rechazo;
    if (decision.decision !== Decision.APROBADO) {
      return { motivo: "DECISION_NO_APROBADA", detalle: "El administrador rechazó el documento" };
    }
    if (decision.docHash !== resultado.docHash || decision.resultadoDigest !== revision.resultadoDigest) {
      return { motivo: "DECISION_INVALIDA", detalle: "La decisión no corresponde a este resultado del IDP" };
    }
    if (decision.decididoEn < resultado.emitidoEn) {
      return { motivo: "DECISION_INVALIDA", detalle: "La decisión es anterior al resultado del IDP" };
    }
    return this.antiguedad(resultado.emitidoEn, segundos, this.plazoRevision);
  }

  private evaluarDecision(
    { instruccion, decisionAdministrador: decision }: SolicitudOperacion,
    contexto: ContextoOperacion,
    arriendo: Arriendo,
    segundos: number,
  ): RechazoOperacion | null {
    if (!decision) {
      return {
        motivo: "DECISION_REQUERIDA",
        detalle: `${instruccion.operacion} requiere la decisión firmada de un administrador`,
      };
    }
    if (!contexto.decision) {
      return { motivo: "DECISION_INVALIDA", detalle: "No se verificó la firma de la decisión" };
    }
    const rechazo = this.acto(contexto.decision.administrador, decision.decididoEn, segundos);
    if (rechazo) return rechazo;
    if (decision.leaseId !== arriendo.leaseId) {
      return {
        motivo: "DECISION_INVALIDA",
        detalle: `La decisión es para el arriendo ${decision.leaseId} y el contrato tiene el ${arriendo.leaseId}`,
      };
    }
    if (decision.parametrosHash !== contexto.decision.parametrosHash) {
      return { motivo: "DECISION_INVALIDA", detalle: "La decisión no corresponde a estos parámetros" };
    }
    return null;
  }

  /** Reglas comunes a todo acto firmado por un administrador: quién lo firmó y cuándo. */
  private acto(administrador: Direccion, decididoEn: number, segundos: number): Rechazo<MotivoActo> | null {
    if (!this.administradores.has(administrador.toLowerCase())) {
      return {
        motivo: "ADMINISTRADOR_NO_AUTORIZADO",
        detalle: `${administrador} no está en la lista de administradores`,
      };
    }
    if (decididoEn > segundos + this.config.toleranciaFuturoSegundos) {
      return { motivo: "DECISION_INVALIDA", detalle: `decididoEn ${decididoEn} es posterior a ${segundos}` };
    }
    if (segundos - decididoEn > this.config.antiguedadMaximaSegundos) {
      return {
        motivo: "DECISION_VENCIDA",
        detalle: `La decisión tiene ${segundos - decididoEn} s; el máximo es ${this.config.antiguedadMaximaSegundos} s`,
      };
    }
    return null;
  }

  private antiguedad(emitidoEn: number, segundos: number, maximo: number): Rechazo | null {
    if (segundos - emitidoEn <= maximo) return null;
    return {
      motivo: "RESULTADO_VENCIDO",
      detalle: `El resultado tiene ${segundos - emitidoEn} s; el máximo es ${maximo} s`,
    };
  }
}

/** Un vencimiento por período, en orden creciente y dentro del plazo del arriendo. */
function validarCalendario(
  terminos: TerminosArriendo,
  calendario: readonly number[],
): RechazoOperacion | null {
  const invalido = (detalle: string): RechazoOperacion => ({ motivo: "CALENDARIO_INVALIDO", detalle });
  if (calendario.length !== terminos.periodos) {
    return invalido(
      `El calendario tiene ${calendario.length} vencimientos y el arriendo ${terminos.periodos} períodos`,
    );
  }
  for (const [i, vence] of calendario.entries()) {
    if (vence < terminos.inicio || vence > terminos.fin) {
      return invalido(`El vencimiento ${i} (${vence}) está fuera del plazo del arriendo`);
    }
    const anterior = calendario[i - 1];
    if (anterior !== undefined && vence <= anterior) {
      return invalido(`El vencimiento ${i} (${vence}) no es posterior al anterior`);
    }
  }
  return null;
}

function periodoPendiente(
  periodo: number,
  arriendo: Arriendo,
  periodosPagados: number | undefined,
): RechazoOperacion | null {
  if (periodo >= arriendo.calendario.length) {
    return {
      motivo: "PERIODO_NO_PENDIENTE",
      detalle: `El arriendo tiene ${arriendo.calendario.length} períodos`,
    };
  }
  if (periodo !== periodosPagados) {
    return {
      motivo: "PERIODO_NO_PENDIENTE",
      detalle: `El período ${periodo} no es el pendiente on-chain (${periodosPagados ?? "sin leer"})`,
    };
  }
  return null;
}

const conjunto = (direcciones: readonly Direccion[]): ReadonlySet<string> =>
  new Set(direcciones.map((d) => d.toLowerCase()));

const enSegundos = (fecha: Date): number => Math.floor(fecha.getTime() / 1000);
