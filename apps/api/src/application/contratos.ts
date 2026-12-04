import {
  aCentavos,
  aMonto,
  autorizarGeneracion,
  calcularCalendario,
  EN_CURSO,
  exigirEstado,
  fechaDe,
  parametrosDecision,
  rolEnContrato,
  segundosDe,
  validarEnvio,
} from "../domain/contrato.js";
import {
  Conflicto,
  NoEncontrado,
  PagosDeshabilitados,
  Prohibido,
  SolicitudInvalida,
} from "../domain/errores.js";
import { autorizarLectura } from "../domain/expediente.js";
import {
  CODIGO_OPERACION,
  type Contrato,
  type DecisionHumana,
  type DecisionOperacion,
  type Expediente,
  type Fecha,
  type MotivoTerminacion,
  type OperacionContrato,
  type ParametrosOperacion,
} from "../domain/modelos.js";
import { POLITICA_VIGENTE, politica } from "../domain/politica.js";
import { actor, esUsuario, type Principal, type Usuario } from "../domain/principal.js";
import type { Repositorios } from "../domain/puertos.js";
import type { Dependencias } from "./dependencias.js";
import { exigirAdministrador } from "./revision.js";
import { type DecisionArriendoFirmada, pedirOperacion, segundos } from "./salida.js";
import { type ContratoVista, type PagoVista, vistaContrato, vistaPago } from "./vistas.js";

interface Dinero {
  readonly monto: string;
  readonly moneda: "USD";
}

/** Acciones de la bitácora al pedir o autorizar cada operación (ADR 0017). */
const ACCIONES: Readonly<Record<ParametrosOperacion["tipo"], { solicitada: string; autorizada: string }>> = {
  CREAR: { solicitada: "contrato.generado", autorizada: "contrato.generado" },
  FIRMAR: { solicitada: "contrato.firma_enviada", autorizada: "contrato.firma_enviada" },
  ACTIVAR: { solicitada: "contrato.activacion_autorizada", autorizada: "contrato.activacion_autorizada" },
  REGISTRAR_PAGO: { solicitada: "pago.solicitado", autorizada: "pago.autorizado" },
  MARCAR_MORA: { solicitada: "mora.detectada", autorizada: "mora.detectada" },
  LIQUIDAR_DEUDA: { solicitada: "pago_multa.solicitado", autorizada: "pago_multa.autorizado" },
  TERMINAR: { solicitada: "terminacion.solicitada", autorizada: "terminacion.autorizada" },
};

/** Operaciones del módulo de pagos (ADR 0030); las demás forman el registro del contrato. */
const OPERACIONES_DE_PAGO: ReadonlySet<ParametrosOperacion["tipo"]> = new Set([
  "REGISTRAR_PAGO",
  "MARCAR_MORA",
  "LIQUIDAR_DEUDA",
]);

export function pagosHabilitados(d: Dependencias): boolean {
  return d.opciones.pagosHabilitados === true;
}

/** Base de los casos de uso del contrato: carga, permisos, autorización firmada y vista. */
abstract class CasoContrato {
  constructor(protected readonly d: Dependencias) {}

  protected get cadena() {
    const { leaseManager, exploradorUrl } = this.d.opciones;
    return {
      ...(leaseManager ? { leaseManager } : {}),
      ...(exploradorUrl ? { exploradorUrl } : {}),
      pagosHabilitados: pagosHabilitados(this.d),
    };
  }

  /** Pagos, mora y multas solo con el módulo de pagos encendido (ADR 0030). */
  protected exigirPagos(tipo: ParametrosOperacion["tipo"]): void {
    if (OPERACIONES_DE_PAGO.has(tipo) && !pagosHabilitados(this.d)) throw new PagosDeshabilitados();
  }

  /** Bloquea el contrato: sus operaciones se deciden de a una. */
  protected async cargar(r: Repositorios, contratoId: string): Promise<[Contrato, Expediente]> {
    const contrato = await r.contratos.bloquear(contratoId);
    const expediente = contrato && (await r.expedientes.buscar(contrato.expedienteId));
    if (!contrato || !expediente) throw new NoEncontrado("El contrato no existe");
    return [contrato, expediente];
  }

  protected async vista(r: Repositorios, contrato: Contrato): Promise<ContratoVista> {
    return vistaContrato(contrato, await r.operaciones.listarPorContrato(contrato.id), this.cadena);
  }

  protected nueva(
    contrato: Contrato,
    parametros: ParametrosOperacion,
    principal: Principal | string,
    ahora: Date,
    estado: "PENDIENTE_APROBACION" | "ENVIADA",
  ): OperacionContrato {
    return {
      id: this.d.ids.uuid(),
      contratoId: contrato.id,
      parametros,
      estado,
      solicitadaPor: typeof principal === "string" ? principal : actor(principal),
      creadaEn: ahora,
      actualizadaEn: ahora,
    };
  }

  /**
   * El administrador firma `DecisionArriendo` con su cuenta custodiada, atada a la operación, al arriendo y a
   * sus parámetros (ADR 0016); el motivo queda en la bitácora y on-chain solo su hash.
   */
  protected async autorizar(
    admin: Usuario,
    contrato: Contrato,
    operacion: OperacionContrato,
    motivo: string,
    ahora: Date,
  ): Promise<{ decision: DecisionOperacion; firmada: DecisionArriendoFirmada }> {
    const { firmas, custodia } = this.d;
    const leaseId = contrato.arriendo?.leaseId;
    if (!leaseId) throw new Conflicto("El contrato todavía no está registrado on-chain");
    const parametrosHash = firmas.hashParametrosArriendo(parametrosDecision(operacion.parametros));
    const motivoHash = firmas.hashMotivo(motivo);
    const decididoEn = segundos(ahora);
    const firmado = await custodia.firmarDecisionArriendo(admin.id, {
      operacionId: operacion.id,
      leaseId,
      operacion: CODIGO_OPERACION[operacion.parametros.tipo],
      parametrosHash,
      motivoHash,
      decididoEn,
    });
    return {
      decision: {
        adminId: admin.id,
        decision: "APROBADO",
        motivo,
        motivoHash,
        decididoEn: new Date(decididoEn * 1000),
        parametrosHash,
        ...firmado,
      },
      firmada: { leaseId, parametrosHash, motivoHash, decididoEn, ...firmado },
    };
  }

  /**
   * Una operación con efecto económico: la del administrador sale firmada hacia el oráculo; la de una parte
   * queda PENDIENTE_APROBACION hasta que un administrador la decida (ADR 0019).
   */
  protected async solicitarOAutorizar(
    r: Repositorios,
    principal: Principal,
    contrato: Contrato,
    parametros: ParametrosOperacion,
    motivoAdministrador: string,
    ahora: Date,
  ): Promise<OperacionContrato> {
    const { ids } = this.d;
    if (esUsuario(principal, "ADMIN")) {
      const admin = exigirAdministrador(principal, this.d.opciones.exigirMfaAdmin);
      validarEnvio(contrato, parametros, await r.operaciones.listarPorContrato(contrato.id), ahora);
      const pendiente = this.nueva(contrato, parametros, principal, ahora, "ENVIADA");
      const { decision, firmada } = await this.autorizar(
        admin,
        contrato,
        pendiente,
        motivoAdministrador,
        ahora,
      );
      const operacion = { ...pendiente, decision };
      await r.operaciones.crear(operacion);
      await pedirOperacion(r, ids, ahora, contrato, operacion, { decision: firmada });
      await registrar(r, principal, ACCIONES[parametros.tipo].autorizada, contrato, operacion, ahora, {
        motivo: motivoAdministrador,
        motivoHash: decision.motivoHash,
        firmante: firmada.firmante,
      });
      return operacion;
    }
    const operacion = this.nueva(contrato, parametros, principal, ahora, "PENDIENTE_APROBACION");
    await r.operaciones.crear(operacion);
    await registrar(r, principal, ACCIONES[parametros.tipo].solicitada, contrato, operacion, ahora);
    return operacion;
  }
}

/** Lo que se guarda en la bitácora de una operación: montos, fechas y direcciones, sin datos personales. */
async function registrar(
  r: Repositorios,
  quien: Principal | string,
  accion: string,
  contrato: Contrato,
  operacion: OperacionContrato,
  ahora: Date,
  extra: Record<string, unknown> = {},
): Promise<void> {
  const { tipo, ...parametros } = operacion.parametros;
  await r.bitacora.registrar(
    {
      actor: typeof quien === "string" ? quien : actor(quien),
      accion,
      entidad: `contrato:${contrato.id}`,
      detalle: {
        operacionId: operacion.id,
        tipo,
        estado: operacion.estado,
        ...textoPlano(parametros),
        ...extra,
      },
    },
    ahora,
  );
}

/** Los `bigint` (centavos) van como texto en JSON. */
export function textoPlano(datos: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(datos).map(([clave, valor]) => [
      clave,
      typeof valor === "bigint" ? valor.toString() : valor,
    ]),
  );
}

function exigirFechaPasada(fecha: Fecha, ahora: Date, campo: string): void {
  if (fecha > fechaDe(ahora)) throw new SolicitudInvalida(`${campo} no puede ser una fecha futura`);
}

/**
 * Genera el contrato BORRADOR y pide al oráculo registrarlo on-chain (`CREAR`) con las atestaciones del
 * arrendador y del arrendatario y el calendario de la política vigente (ADR 0016 y 0019).
 */
export class GenerarContrato extends CasoContrato {
  async ejecutar(
    principal: Principal,
    expedienteId: string,
    datos: { canonMensual: Dinero; deposito: Dinero; inicio: Fecha; fin: Fecha; diaDePago: number },
  ): Promise<ContratoVista> {
    const { uow, reloj, ids } = this.d;
    return uow.ejecutar(async (r) => {
      const expediente = await r.expedientes.bloquear(expedienteId);
      if (!expediente) throw new NoEncontrado("El expediente no existe");
      autorizarGeneracion(expediente, principal);
      if (expediente.estado !== "APROBADO") {
        throw new Conflicto(
          `El expediente está ${expediente.estado}: el contrato requiere el expediente APROBADO`,
        );
      }
      const existente = await r.contratos.buscarPorExpediente(expedienteId);
      if (existente) await this.exigirRegenerable(r, existente);

      const canon = aCentavos(datos.canonMensual.monto);
      if (canon === 0n) throw new SolicitudInvalida("El canon mensual debe ser mayor que cero");
      const calendario = calcularCalendario(datos.inicio, datos.fin, datos.diaDePago);
      const { diasGracia, multaBps } = politica(POLITICA_VIGENTE);
      const arrendador = expediente.partes.find((p) => p.rol === "ARRENDADOR");
      const arrendatario = expediente.partes.find((p) => p.rol === "ARRENDATARIO");
      if (!arrendador || !arrendatario)
        throw new Conflicto("El expediente no tiene arrendador y arrendatario");
      // El LeaseManager acepta solo atestaciones cuyo receptor es el arrendador o el arrendatario.
      const atestaciones = (await r.documentos.listarPorExpediente(expedienteId))
        .filter(
          (d) => d.estado === "ATESTADO" && (d.parteId === arrendador.id || d.parteId === arrendatario.id),
        )
        .flatMap((d) => (d.atestacion ? [d.atestacion.easUid] : []));
      if (atestaciones.length > 32) throw new Conflicto("El contrato admite hasta 32 documentos atestados");

      const ahora = reloj.ahora();
      const contrato: Contrato = {
        id: existente?.id ?? ids.uuid(),
        expedienteId,
        estado: "BORRADOR",
        canon,
        deposito: aCentavos(datos.deposito.monto),
        inicio: datos.inicio,
        fin: datos.fin,
        diaDePago: datos.diaDePago,
        calendario,
        politicaVersion: POLITICA_VIGENTE,
        diasGracia,
        multaBps,
        arrendador: arrendador.direccion,
        arrendatario: arrendatario.direccion,
        atestaciones,
        creadoPor: actor(principal),
        firmas: [],
        creadoEn: existente?.creadoEn ?? ahora,
        actualizadoEn: ahora,
      };
      if (existente) await r.contratos.actualizar(contrato);
      else await r.contratos.crear(contrato);
      const operacion = this.nueva(contrato, { tipo: "CREAR" }, principal, ahora, "ENVIADA");
      await r.operaciones.crear(operacion);
      await pedirOperacion(r, ids, ahora, contrato, operacion);
      await registrar(r, principal, ACCIONES.CREAR.solicitada, contrato, operacion, ahora, {
        canon: canon.toString(),
        deposito: contrato.deposito.toString(),
        inicio: contrato.inicio,
        fin: contrato.fin,
        periodos: calendario.length,
        politicaVersion: POLITICA_VIGENTE,
        atestaciones,
        regenerado: existente !== null,
      });
      return this.vista(r, contrato);
    });
  }

  /** Solo se reemplaza un BORRADOR cuyo registro on-chain fue rechazado. */
  private async exigirRegenerable(r: Repositorios, contrato: Contrato): Promise<void> {
    if (contrato.estado !== "BORRADOR") throw new Conflicto("El expediente ya tiene un contrato registrado");
    const enVuelo = (await r.operaciones.listarPorContrato(contrato.id)).some(
      (o) => o.parametros.tipo === "CREAR" && o.estado !== "RECHAZADA",
    );
    if (enVuelo) throw new Conflicto("El contrato se está registrando on-chain");
  }
}

export class ObtenerContrato extends CasoContrato {
  async ejecutar(principal: Principal, contratoId: string): Promise<ContratoVista> {
    return this.d.uow.ejecutar(async (r) => {
      const contrato = await r.contratos.buscar(contratoId);
      const expediente = contrato && (await r.expedientes.buscar(contrato.expedienteId));
      if (!contrato || !expediente) throw new NoEncontrado("El contrato no existe");
      autorizarLectura(expediente, principal, actor(principal));
      return this.vista(r, contrato);
    });
  }
}

export class ListarPagos extends CasoContrato {
  async ejecutar(principal: Principal, contratoId: string): Promise<{ items: PagoVista[] }> {
    return this.d.uow.ejecutar(async (r) => {
      const contrato = await r.contratos.buscar(contratoId);
      const expediente = contrato && (await r.expedientes.buscar(contrato.expedienteId));
      if (!contrato || !expediente) throw new NoEncontrado("El contrato no existe");
      autorizarLectura(expediente, principal, actor(principal));
      const pagos = (await r.operaciones.listarPorContrato(contratoId)).filter(
        (o) => o.parametros.tipo === "REGISTRAR_PAGO",
      );
      return { items: pagos.map((o) => vistaPago(contrato, o)) };
    });
  }
}

/**
 * La parte acepta los términos y su cuenta custodiada firma `LeaseSignature` (ADR 0018), que el `LeaseManager`
 * verifica on-chain. Con las dos firmas el contrato queda FIRMADO.
 */
export class FirmarContrato extends CasoContrato {
  async ejecutar(
    principal: Principal,
    contratoId: string,
    _datos: { aceptaTerminos: true },
  ): Promise<ContratoVista> {
    const { uow, reloj, ids, custodia, opciones } = this.d;
    return uow.ejecutar(async (r) => {
      const [contrato, expediente] = await this.cargar(r, contratoId);
      const rol = rolEnContrato(expediente, principal);
      if (!rol || principal.tipo !== "usuario") {
        throw new Prohibido("Solo el arrendador o el arrendatario del contrato pueden firmarlo");
      }
      const arriendo = exigirEstado(contrato, ["VALIDADO"], "firmarlo");
      if (contrato.firmas.some((f) => f.rol === rol)) throw new Conflicto("La parte ya firmó el contrato");
      if (!opciones.leaseManager) {
        throw new Conflicto("El módulo no tiene configurado el LeaseManager (API_LEASE_MANAGER)");
      }
      const esperado = rol === "ARRENDADOR" ? contrato.arrendador : contrato.arrendatario;
      if (custodia.direccion(principal.id).toLowerCase() !== esperado.toLowerCase()) {
        throw new Conflicto("La cuenta custodiada de la parte no es la de los términos del contrato");
      }

      const ahora = reloj.ahora();
      const operacion = this.nueva(contrato, { tipo: "FIRMAR", rol }, principal, ahora, "ENVIADA");
      await r.operaciones.crear(operacion);
      const firma = await custodia.firmarArriendo(principal.id, opciones.leaseManager, {
        leaseId: arriendo.leaseId,
        landlord: contrato.arrendador,
        tenant: contrato.arrendatario,
        rent: contrato.canon,
        deposit: contrato.deposito,
        startsAt: segundosDe(contrato.inicio),
        endsAt: segundosDe(contrato.fin),
        periods: contrato.calendario.length,
        graceDays: contrato.diasGracia,
        lateFeeBps: contrato.multaBps,
        policyVersion: contrato.politicaVersion,
        // El mismo calendario que la API envió al crear el arriendo (salida.ts).
        schedule: contrato.calendario.map((v) => segundosDe(v.vence)),
      });
      await pedirOperacion(r, ids, ahora, contrato, operacion, { parte: firma });
      await registrar(r, principal, ACCIONES.FIRMAR.solicitada, contrato, operacion, ahora, {
        firmante: firma.firmante,
      });
      return this.vista(r, contrato);
    });
  }
}

/** El administrador confirma el depósito recibido fuera del sistema y autoriza activar el arriendo. */
export class ActivarContrato extends CasoContrato {
  async ejecutar(
    principal: Principal,
    contratoId: string,
    datos: { fechaRecepcion: Fecha; referenciaExterna: string },
  ): Promise<ContratoVista> {
    exigirAdministrador(principal, this.d.opciones.exigirMfaAdmin);
    const { uow, reloj } = this.d;
    return uow.ejecutar(async (r) => {
      const [contrato] = await this.cargar(r, contratoId);
      const ahora = reloj.ahora();
      exigirFechaPasada(datos.fechaRecepcion, ahora, "fechaRecepcion");
      await this.solicitarOAutorizar(
        r,
        principal,
        contrato,
        { tipo: "ACTIVAR", fechaRecepcion: datos.fechaRecepcion, referencia: datos.referenciaExterna },
        datos.referenciaExterna,
        ahora,
      );
      return this.vista(r, contrato);
    });
  }
}

export class RegistrarPago extends CasoContrato {
  async ejecutar(
    principal: Principal,
    contratoId: string,
    datos: { periodo: string; monto: Dinero; fechaPago: Fecha; referenciaExterna?: string },
  ): Promise<PagoVista> {
    this.exigirPagos("REGISTRAR_PAGO");
    const { uow, reloj } = this.d;
    return uow.ejecutar(async (r) => {
      const [contrato, expediente] = await this.cargar(r, contratoId);
      exigirSolicitante(principal, expediente, ["ARRENDATARIO"], "registrar pagos");
      const arriendo = exigirEstado(contrato, EN_CURSO, "registrar pagos");
      const periodo = contrato.calendario.findIndex((v) => v.periodo === datos.periodo);
      if (periodo < 0)
        throw new SolicitudInvalida(`El período ${datos.periodo} no está en el calendario del contrato`);
      const monto = aCentavos(datos.monto.monto);
      if (monto !== contrato.canon) {
        throw new SolicitudInvalida(
          `El pago mensual es por el canon completo: ${aMonto(contrato.canon)} USD`,
        );
      }
      const ahora = reloj.ahora();
      exigirFechaPasada(datos.fechaPago, ahora, "fechaPago");
      if (periodo < arriendo.periodosPagados)
        throw new Conflicto(`El período ${datos.periodo} ya está pagado`);

      const operacion = await this.solicitarOAutorizar(
        r,
        principal,
        contrato,
        {
          tipo: "REGISTRAR_PAGO",
          periodo,
          monto,
          fechaPago: datos.fechaPago,
          ...(datos.referenciaExterna ? { referencia: datos.referenciaExterna } : {}),
        },
        datos.referenciaExterna ?? `Pago del período ${datos.periodo} recibido el ${datos.fechaPago}`,
        ahora,
      );
      return vistaPago(contrato, operacion);
    });
  }
}

export class RegistrarPagoMulta extends CasoContrato {
  async ejecutar(
    principal: Principal,
    contratoId: string,
    datos: { monto: Dinero; fechaPago: Fecha; referenciaExterna?: string },
  ): Promise<ContratoVista> {
    this.exigirPagos("LIQUIDAR_DEUDA");
    const { uow, reloj } = this.d;
    return uow.ejecutar(async (r) => {
      const [contrato, expediente] = await this.cargar(r, contratoId);
      exigirSolicitante(principal, expediente, ["ARRENDATARIO"], "registrar pagos de multas");
      const arriendo = exigirEstado(contrato, EN_CURSO, "registrar pagos de multas");
      const monto = aCentavos(datos.monto.monto);
      if (monto === 0n) throw new SolicitudInvalida("El monto debe ser mayor que cero");
      if (monto > arriendo.deuda) {
        throw new Conflicto(`El monto supera la deuda por multas vigente (${aMonto(arriendo.deuda)} USD)`);
      }
      const ahora = reloj.ahora();
      exigirFechaPasada(datos.fechaPago, ahora, "fechaPago");
      await this.solicitarOAutorizar(
        r,
        principal,
        contrato,
        {
          tipo: "LIQUIDAR_DEUDA",
          monto,
          fechaPago: datos.fechaPago,
          ...(datos.referenciaExterna ? { referencia: datos.referenciaExterna } : {}),
        },
        datos.referenciaExterna ?? `Pago de multas recibido el ${datos.fechaPago}`,
        ahora,
      );
      return this.vista(r, contrato);
    });
  }
}

export class TerminarContrato extends CasoContrato {
  async ejecutar(
    principal: Principal,
    contratoId: string,
    datos: { motivo: MotivoTerminacion },
  ): Promise<ContratoVista> {
    const { uow, reloj } = this.d;
    return uow.ejecutar(async (r) => {
      const [contrato, expediente] = await this.cargar(r, contratoId);
      exigirSolicitante(principal, expediente, ["ARRENDADOR", "ARRENDATARIO"], "terminar el contrato");
      const ahora = reloj.ahora();
      const parametros = { tipo: "TERMINAR", motivo: datos.motivo } as const;
      // La parte recibe el conflicto ahora, no cuando el administrador decida.
      validarEnvio(contrato, parametros, [], ahora);
      await this.solicitarOAutorizar(
        r,
        principal,
        contrato,
        parametros,
        `Terminación por ${datos.motivo}`,
        ahora,
      );
      return this.vista(r, contrato);
    });
  }
}

/** Un administrador, o una parte con alguno de los roles; los demás no piden operaciones del contrato. */
function exigirSolicitante(
  principal: Principal,
  expediente: Expediente,
  roles: readonly ("ARRENDADOR" | "ARRENDATARIO")[],
  accion: string,
): void {
  if (esUsuario(principal, "ADMIN")) return;
  const rol = rolEnContrato(expediente, principal);
  if (rol && roles.includes(rol)) return;
  const quienes = roles.map((r) => (r === "ARRENDADOR" ? "el arrendador" : "el arrendatario")).join(" o ");
  throw new Prohibido(`Solo ${quienes} del contrato o un administrador pueden ${accion}`);
}

/**
 * El administrador decide una solicitud de una parte (ADR 0019). Una aprobación se firma con
 * `DecisionArriendo` y sale hacia el oráculo; un rechazo queda en la API, sin llegar a la cadena.
 */
export class DecidirSolicitud extends CasoContrato {
  async ejecutar(
    principal: Principal,
    solicitudId: string,
    datos: { decision: DecisionHumana; motivo: string },
  ): Promise<ContratoVista> {
    const admin = exigirAdministrador(principal, this.d.opciones.exigirMfaAdmin);
    const { uow, reloj, ids, firmas } = this.d;
    return uow.ejecutar(async (r) => {
      const encontrada = await r.operaciones.buscar(solicitudId);
      if (!encontrada) throw new NoEncontrado("La solicitud no existe");
      const [contrato] = await this.cargar(r, encontrada.contratoId);
      const solicitud = (await r.operaciones.buscar(solicitudId)) ?? encontrada;
      if (solicitud.estado !== "PENDIENTE_APROBACION") throw new Conflicto("La solicitud ya fue decidida");
      const ahora = reloj.ahora();

      if (datos.decision === "RECHAZADO") {
        const rechazada: OperacionContrato = {
          ...solicitud,
          estado: "RECHAZADA",
          decision: {
            adminId: admin.id,
            decision: "RECHAZADO",
            motivo: datos.motivo,
            motivoHash: firmas.hashMotivo(datos.motivo),
            decididoEn: new Date(segundos(ahora) * 1000),
          },
          motivoRechazo: `Rechazada por el administrador: ${datos.motivo}`,
          actualizadaEn: ahora,
        };
        await r.operaciones.actualizar(rechazada);
        await registrar(r, principal, "solicitud.rechazada", contrato, rechazada, ahora, {
          motivo: datos.motivo,
        });
        return this.vista(r, contrato);
      }

      // Un pago pedido antes de apagar el módulo se puede rechazar, pero no aprobar (ADR 0030).
      this.exigirPagos(solicitud.parametros.tipo);
      validarEnvio(contrato, solicitud.parametros, await r.operaciones.listarPorContrato(contrato.id), ahora);
      const { decision, firmada } = await this.autorizar(admin, contrato, solicitud, datos.motivo, ahora);
      const aprobada: OperacionContrato = { ...solicitud, estado: "ENVIADA", decision, actualizadaEn: ahora };
      await r.operaciones.actualizar(aprobada);
      await pedirOperacion(r, ids, ahora, contrato, aprobada, { decision: firmada });
      await registrar(
        r,
        principal,
        ACCIONES[solicitud.parametros.tipo].autorizada,
        contrato,
        aprobada,
        ahora,
        {
          motivo: datos.motivo,
          motivoHash: decision.motivoHash,
          firmante: firmada.firmante,
        },
      );
      return this.vista(r, contrato);
    });
  }
}
