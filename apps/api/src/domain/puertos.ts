import type { AlcanceCatalogo, AlcancePostulaciones } from "./catalogo.js";
import type { AlcanceListado } from "./expediente.js";
import type {
  Contrato,
  DecisionIa,
  Documento,
  EstadoDocumento,
  EstadoExpediente,
  EstadoInmueble,
  EstadoPostulacion,
  EventoAuditoria,
  EventoDominio,
  Expediente,
  Hallazgo,
  Hex,
  HistorialArrendatario,
  Inmueble,
  MensajeResultadoIdp,
  MotivoTerminacion,
  OperacionContrato,
  Parte,
  Postulacion,
  RevisionHumana,
  Revocacion,
  SuscripcionWebhook,
  TipoDocumento,
  TipoEvento,
  TipoInmueble,
  Validacion,
} from "./modelos.js";

/** Puertos del dominio (ADR 0003): los implementan los adaptadores de `infrastructure`. */

export interface Reloj {
  ahora(): Date;
}

export interface GeneradorIds {
  uuid(): string;
  /** Secreto aleatorio de 32 bytes en texto, por ejemplo para firmar webhooks. */
  secreto(): string;
}

/** Huellas de documentos (ADR 0018). */
export interface Huellas {
  sha256(datos: Uint8Array): Hex;
  /** 32 bytes aleatorios. */
  sal(): Hex;
  /** `SHA-256(sal ‖ sha256)`, con `sha256` el hash del archivo. */
  huella(sha256: Hex, sal: Hex): Hex;
}

/** Almacenamiento de objetos (Supabase Storage o disco). Solo recibe datos ya cifrados. */
export interface Almacen {
  guardar(clave: string, datos: Uint8Array): Promise<void>;
  leer(clave: string): Promise<Uint8Array>;
  borrar(clave: string): Promise<void>;
}

/** Claves del cifrado por sobre (ADR 0018): la clave maestra nunca sale del proveedor. */
export interface ProveedorClaves {
  /** Clave de datos AES-256 nueva, en claro y envuelta con la clave maestra. */
  nuevaClaveDeDatos(): Promise<{ readonly clave: Uint8Array; readonly envuelta: Uint8Array }>;
  abrirClaveDeDatos(envuelta: Uint8Array): Promise<Uint8Array>;
  /** Protege con la clave maestra un secreto propio del módulo, como el de un webhook. */
  proteger(secreto: Uint8Array, contexto: string): Promise<Uint8Array>;
  revelar(protegido: Uint8Array, contexto: string): Promise<Uint8Array>;
}

/** AES-256-GCM con dato asociado: un cifrado no se puede mover a otro `contexto`. */
export interface Cifrador {
  cifrar(clave: Uint8Array, datos: Uint8Array, contexto: string): Uint8Array;
  descifrar(clave: Uint8Array, cifrado: Uint8Array, contexto: string): Uint8Array;
}

export interface SolicitudIdp {
  readonly tipo: TipoDocumento;
  readonly archivo: Uint8Array;
  readonly mime: string;
  readonly sal: Hex;
  readonly nombreDeclarado?: string;
  readonly identificacionDeclarada?: string;
}

export interface ResultadoIdp {
  readonly decision: DecisionIa;
  readonly score: number;
  readonly hallazgos: readonly Hallazgo[];
  readonly camposExtraidos: Readonly<Record<string, string | null>>;
  readonly modelVersion: string;
  readonly docHash: Hex;
  readonly emitidoEn: Date;
  readonly firma: Hex;
  readonly firmante: Hex;
  readonly mensajeFirmado: MensajeResultadoIdp;
}

/**
 * Motor IDP (`services/idp`). Falla con `DocumentoNoProcesable` si el documento no se puede validar; cualquier
 * otro error es transitorio y la cola reintenta.
 */
export interface MotorIdp {
  validar(solicitud: SolicitudIdp): Promise<ResultadoIdp>;
}

/** Mensaje EIP-712 `DecisionRevision` (dominio GobernanzaBEMANI v1, ADR 0015). */
export interface DecisionRevisionFirmable {
  readonly docHash: Hex;
  readonly resultadoDigest: Hex;
  readonly decision: number;
  readonly motivoHash: Hex;
  readonly decididoEn: number;
}

/** Mensaje EIP-712 `RevocacionAtestacion` (dominio GobernanzaBEMANI v1, ADR 0015). */
export interface RevocacionFirmable {
  readonly easUid: Hex;
  readonly docHash: Hex;
  readonly motivoHash: Hex;
  readonly decididoEn: number;
}

/**
 * Mensaje EIP-712 `LeaseSignature` del `LeaseManager` (dominio LeaseManager v1): el struct `Terms` con el
 * `leaseId` y el calendario de vencimientos que quedó fijado on-chain (ADR 0026). Montos en centavos y fechas
 * en segundos Unix.
 */
export interface TerminosFirmables {
  readonly leaseId: string;
  readonly landlord: Hex;
  readonly tenant: Hex;
  readonly rent: bigint;
  readonly deposit: bigint;
  readonly startsAt: number;
  readonly endsAt: number;
  readonly periods: number;
  readonly graceDays: number;
  readonly lateFeeBps: number;
  readonly policyVersion: number;
  readonly schedule: readonly number[];
}

/** Mensaje EIP-712 `DecisionArriendo` (dominio GobernanzaBEMANI v1, ADR 0016). */
export interface DecisionArriendoFirmable {
  readonly operacionId: string;
  readonly leaseId: string;
  readonly operacion: number;
  readonly parametrosHash: Hex;
  readonly motivoHash: Hex;
  readonly decididoEn: number;
}

/** Parámetros on-chain que ata la decisión del administrador, sin el `leaseId` (ADR 0016). */
export type ParametrosDecision =
  | { readonly operacion: "ACTIVAR" }
  | { readonly operacion: "REGISTRAR_PAGO"; readonly periodo: number; readonly pagadoEn: number }
  | { readonly operacion: "LIQUIDAR_DEUDA"; readonly monto: bigint }
  | { readonly operacion: "TERMINAR"; readonly motivo: MotivoTerminacion };

export interface Firmado {
  readonly firma: Hex;
  readonly firmante: Hex;
}

/** Cuentas custodiadas de usuarios y administradores (ADR 0008 y 0018). */
export interface Custodia {
  direccion(usuarioId: string): Hex;
  firmarDecisionRevision(usuarioId: string, mensaje: DecisionRevisionFirmable): Promise<Firmado>;
  firmarRevocacion(usuarioId: string, mensaje: RevocacionFirmable): Promise<Firmado>;
  /** Aceptación de los términos por una parte, verificable por el `LeaseManager` en `leaseManager`. */
  firmarArriendo(usuarioId: string, leaseManager: Hex, terminos: TerminosFirmables): Promise<Firmado>;
  firmarDecisionArriendo(usuarioId: string, mensaje: DecisionArriendoFirmable): Promise<Firmado>;
}

export interface FirmasEip712 {
  /** keccak-256 del motivo en UTF-8: lo único del motivo que llega al oráculo. */
  hashMotivo(motivo: string): Hex;
  /** Digest EIP-712 del `ResultadoValidacion` del IDP: ata la decisión del administrador a ese resultado. */
  digestResultadoIdp(mensaje: MensajeResultadoIdp): Hex;
  /** keccak-256 de `abi.encode` de los parámetros on-chain, como lo calcula el oráculo. */
  hashParametrosArriendo(parametros: ParametrosDecision): Hex;
}

export interface FiltroExpedientes {
  readonly alcance: AlcanceListado;
  readonly estado?: EstadoExpediente;
  readonly externalPropertyId?: string;
  /** Posición del último expediente de la página anterior, en orden del más reciente al más antiguo. */
  readonly antesDe?: { readonly creadoEn: Date; readonly id: string };
  readonly limite: number;
}

export interface ResumenExpediente {
  readonly expediente: Expediente;
  readonly documentosPorEstado: Readonly<Partial<Record<EstadoDocumento, number>>>;
  readonly contratoId: string | null;
}

export interface RepositorioExpedientes {
  buscar(id: string): Promise<Expediente | null>;
  /** Del más reciente al más antiguo (creadoEn, id), con el alcance del principal ya aplicado. */
  listar(filtro: FiltroExpedientes): Promise<ResumenExpediente[]>;
  /** Como `buscar`, pero bloquea la fila hasta el fin de la transacción para serializar sus cambios. */
  bloquear(id: string): Promise<Expediente | null>;
  crear(expediente: Expediente): Promise<void>;
  actualizarEstado(id: string, estado: EstadoExpediente, ahora: Date): Promise<void>;
  agregarParte(parte: Parte): Promise<void>;
}

export interface RepositorioDocumentos {
  buscar(id: string): Promise<Documento | null>;
  buscarPorHuella(huella: Hex): Promise<Documento | null>;
  listarPorExpediente(expedienteId: string): Promise<Documento[]>;
  crear(documento: Documento): Promise<void>;
  /** Guarda el estado, el motivo y la atestación. */
  actualizar(documento: Documento): Promise<void>;
}

export interface RepositorioValidaciones {
  buscar(id: string): Promise<Validacion | null>;
  ultimaDe(documentoId: string): Promise<Validacion | null>;
  crear(validacion: Validacion): Promise<void>;
  registrarRevision(validacionId: string, revision: RevisionHumana): Promise<void>;
}

export interface RepositorioRevocaciones {
  enCurso(documentoId: string): Promise<Revocacion | null>;
  crear(revocacion: Revocacion): Promise<void>;
  actualizar(revocacion: Revocacion): Promise<void>;
}

export interface RepositorioContratos {
  buscar(id: string): Promise<Contrato | null>;
  /** Como `buscar`, pero bloquea la fila hasta el fin de la transacción: serializa las operaciones. */
  bloquear(id: string): Promise<Contrato | null>;
  buscarPorExpediente(expedienteId: string): Promise<Contrato | null>;
  crear(contrato: Contrato): Promise<void>;
  /** Guarda todo el contrato: términos, estado, arriendo on-chain y firmas. */
  actualizar(contrato: Contrato): Promise<void>;
  /** Ids de los contratos ACTIVO, para la vigilancia de mora. */
  listarActivos(): Promise<string[]>;
  /** Contratos en los que el usuario fue arrendatario, con sus pagos: insumo del puntaje BEMANI (ADR 0028). */
  historialArrendatario(externalUserId: string, excluirExpedienteId?: string): Promise<HistorialArrendatario>;
}

export interface FiltroInmuebles {
  readonly alcance: AlcanceCatalogo;
  readonly tipo?: TipoInmueble;
  readonly estado?: EstadoInmueble;
  /** Centavos. */
  readonly canonMaximo?: bigint;
  readonly habitacionesMinimas?: number;
  /** Posición del último inmueble de la página anterior, del más reciente al más antiguo. */
  readonly antesDe?: { readonly creadoEn: Date; readonly id: string };
  readonly limite: number;
}

/** Cuántas postulaciones tiene un inmueble y cuántas esperan la decisión. */
export interface ConteoPostulaciones {
  readonly total: number;
  readonly pendientes: number;
}

export interface RepositorioInmuebles {
  buscar(id: string): Promise<Inmueble | null>;
  /** Como `buscar`, pero bloquea la fila: serializa postulaciones y decisiones sobre el inmueble. */
  bloquear(id: string): Promise<Inmueble | null>;
  listar(filtro: FiltroInmuebles): Promise<Inmueble[]>;
  crear(inmueble: Inmueble): Promise<void>;
  actualizarEstado(id: string, estado: EstadoInmueble, ahora: Date): Promise<void>;
  contarPostulaciones(ids: readonly string[]): Promise<ReadonlyMap<string, ConteoPostulaciones>>;
}

export interface FiltroPostulaciones {
  readonly alcance: AlcancePostulaciones;
  readonly inmuebleId?: string;
  readonly estado?: EstadoPostulacion;
  readonly antesDe?: { readonly creadoEn: Date; readonly id: string };
  readonly limite: number;
}

export interface RepositorioPostulaciones {
  buscar(id: string): Promise<Postulacion | null>;
  /** La postulación que abrió el expediente, si la hay (relación 1 a 1). */
  buscarPorExpediente(expedienteId: string): Promise<Postulacion | null>;
  bloquear(id: string): Promise<Postulacion | null>;
  listarPorInmueble(inmuebleId: string): Promise<Postulacion[]>;
  /** De la más reciente a la más antigua, con el alcance de quien consulta ya aplicado. */
  listar(filtro: FiltroPostulaciones): Promise<Postulacion[]>;
  crear(postulacion: Postulacion): Promise<void>;
  /** Guarda el estado, el motivo y la fecha de la decisión. */
  actualizar(postulacion: Postulacion): Promise<void>;
}

export interface RepositorioOperaciones {
  buscar(id: string): Promise<OperacionContrato | null>;
  /** En orden de creación. */
  listarPorContrato(contratoId: string): Promise<OperacionContrato[]>;
  /** Falla con `Conflicto` si ya hay una operación vigente que solo puede existir una vez (ADR 0019). */
  crear(operacion: OperacionContrato): Promise<void>;
  actualizar(operacion: OperacionContrato): Promise<void>;
}

export interface RepositorioSuscripciones {
  crear(suscripcion: SuscripcionWebhook): Promise<void>;
  buscar(id: string): Promise<SuscripcionWebhook | null>;
  activasPara(tipo: TipoEvento): Promise<SuscripcionWebhook[]>;
}

export interface EntradaAuditoria {
  readonly actor: string;
  readonly accion: string;
  /** `tipo:id`, por ejemplo `documento:<uuid>`. */
  readonly entidad: string;
  /** Contexto sin datos personales; se guarda con su hash en la cadena. */
  readonly detalle: Readonly<Record<string, unknown>>;
}

export interface FiltroAuditoria {
  /** Tipo (`documento`) o entidad exacta (`documento:<uuid>`). */
  readonly entidad?: string;
  readonly actor?: string;
  /** Secuencia del último evento de la página anterior. */
  readonly despuesDe?: number;
  readonly limite: number;
}

export interface Bitacora {
  registrar(entrada: EntradaAuditoria, ahora: Date): Promise<void>;
  listar(filtro: FiltroAuditoria): Promise<EventoAuditoria[]>;
}

/** Mensajes que salen por el outbox (ADR 0017). */
export type MensajeSaliente =
  | {
      readonly destino: "api.validaciones";
      readonly trabajo: "validar-documento";
      readonly datos: { documentoId: string };
    }
  | {
      readonly destino: "oraculo.atestaciones";
      readonly trabajo: "atestar-documento" | "revocar-atestacion" | "operar-arriendo";
      readonly datos: Readonly<Record<string, unknown>>;
    }
  | { readonly destino: "api.eventos"; readonly trabajo: "evento-dominio"; readonly datos: EventoDominio };

export interface Bandeja {
  /** `id` es también el id del mensaje y el jobId en la cola. */
  encolar(id: string, mensaje: MensajeSaliente, ahora: Date): Promise<void>;
}

export interface Repositorios {
  readonly expedientes: RepositorioExpedientes;
  readonly documentos: RepositorioDocumentos;
  readonly validaciones: RepositorioValidaciones;
  readonly revocaciones: RepositorioRevocaciones;
  readonly contratos: RepositorioContratos;
  readonly operaciones: RepositorioOperaciones;
  readonly inmuebles: RepositorioInmuebles;
  readonly postulaciones: RepositorioPostulaciones;
  readonly suscripciones: RepositorioSuscripciones;
  readonly bitacora: Bitacora;
  readonly bandeja: Bandeja;
}

/** Ejecuta el trabajo en una transacción: o se guardan todos sus cambios y mensajes, o ninguno. */
export interface UnidadDeTrabajo {
  ejecutar<T>(trabajo: (repositorios: Repositorios) => Promise<T>): Promise<T>;
}

/** Entrega HTTP de un evento, firmado con HMAC-SHA256 y el secreto de la suscripción; devuelve el código. */
export interface ClienteWebhooks {
  entregar(url: string, evento: EventoDominio, secreto: string): Promise<number>;
}

/** Encola la entrega de un evento a una suscripción (`api.webhooks`). */
export interface ColaEntregas {
  encolar(evento: EventoDominio, suscripcionId: string): Promise<void>;
}
