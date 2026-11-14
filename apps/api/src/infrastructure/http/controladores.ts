import { createHash } from "node:crypto";
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { ObtenerArchivoDocumento } from "../../application/archivo-documento.js";
import type { ListarAuditoria } from "../../application/auditoria.js";
import type {
  CambiarEstadoInmueble,
  ListarInmuebles,
  ObtenerInmueble,
  PublicacionInmueble,
  PublicarInmueble,
} from "../../application/catalogo.js";
import type {
  ActivarContrato,
  DecidirSolicitud,
  FirmarContrato,
  GenerarContrato,
  ListarPagos,
  ObtenerContrato,
  RegistrarPago,
  RegistrarPagoMulta,
  TerminarContrato,
} from "../../application/contratos.js";
import type {
  AgregarParte,
  CrearExpediente,
  ListarExpedientes,
  ObtenerExpediente,
} from "../../application/expedientes.js";
import type {
  DatosPostulacion,
  DecidirPostulacion,
  ListarPostulaciones,
  ObtenerPostulacion,
  Postular,
  RetirarPostulacion,
} from "../../application/postulaciones.js";
import type { DecidirRevision, ObtenerValidacion } from "../../application/revision.js";
import type { RevocarAtestacion } from "../../application/revocar-atestacion.js";
import type { SubirDocumento } from "../../application/subir-documento.js";
import type { VerificarDocumento } from "../../application/verificar-documento.js";
import type { SuscribirWebhook } from "../../application/webhooks.js";
import { SolicitudInvalida, TipoDeArchivoNoSoportado } from "../../domain/errores.js";
import type {
  DecisionHumana,
  EstadoExpediente,
  EstadoInmueble,
  EstadoPostulacion,
  Hex,
  MotivoTerminacion,
  RolParte,
  TipoDocumento,
  TipoEvento,
  TipoInmueble,
} from "../../domain/modelos.js";
import type { Principal } from "../../domain/principal.js";
import { ErrorOauth, ServicioTokens } from "../auth/tokens.js";
import { jsonCanonico, sha256Hex } from "../persistencia/canonico.js";
import { PrincipalActual, Publico } from "./autenticacion.js";
import { validarCuerpo, validarEsquema } from "./contrato.js";
import { Idempotencia } from "./idempotencia.js";
import { PeticionFueraDeContrato } from "./problemas.js";

export const CASOS = Symbol("CasosHttp");

export interface CasosHttp {
  readonly crearExpediente: CrearExpediente;
  readonly obtenerExpediente: ObtenerExpediente;
  readonly listarExpedientes: ListarExpedientes;
  readonly agregarParte: AgregarParte;
  readonly subirDocumento: SubirDocumento;
  readonly obtenerValidacion: ObtenerValidacion;
  readonly obtenerArchivo: ObtenerArchivoDocumento;
  readonly decidirRevision: DecidirRevision;
  readonly revocarAtestacion: RevocarAtestacion;
  readonly verificarDocumento: VerificarDocumento;
  readonly listarAuditoria: ListarAuditoria;
  readonly suscribirWebhook: SuscribirWebhook;
  readonly generarContrato: GenerarContrato;
  readonly obtenerContrato: ObtenerContrato;
  readonly listarPagos: ListarPagos;
  readonly firmarContrato: FirmarContrato;
  readonly activarContrato: ActivarContrato;
  readonly registrarPago: RegistrarPago;
  readonly registrarPagoMulta: RegistrarPagoMulta;
  readonly terminarContrato: TerminarContrato;
  readonly decidirSolicitud: DecidirSolicitud;
  readonly publicarInmueble: PublicarInmueble;
  readonly listarInmuebles: ListarInmuebles;
  readonly obtenerInmueble: ObtenerInmueble;
  readonly cambiarEstadoInmueble: CambiarEstadoInmueble;
  readonly postular: Postular;
  readonly listarPostulaciones: ListarPostulaciones;
  readonly obtenerPostulacion: ObtenerPostulacion;
  readonly decidirPostulacion: DecidirPostulacion;
  readonly retirarPostulacion: RetirarPostulacion;
}

interface Dinero {
  monto: string;
  moneda: "USD";
}

/** El cuerpo cumple el `requestBody` de la operación en `openapi.yaml`, o la petición falla con 400. */
function segunContrato<T>(operationId: string, cuerpo: unknown): T {
  const { valido, errores } = validarCuerpo(operationId, cuerpo);
  if (!valido) throw new PeticionFueraDeContrato(errores);
  return cuerpo as T;
}

/** `limit` de la paginación por cursor: entero entre 1 y 100, 20 por omisión. */
function limite(limit: string | undefined): number {
  const valor = limit === undefined ? 20 : Number(limit);
  if (!Number.isInteger(valor) || valor < 1 || valor > 100) {
    throw new SolicitudInvalida("limit debe ser un entero entre 1 y 100");
  }
  return valor;
}

const huellaJson = (cuerpo: unknown) => sha256Hex(jsonCanonico(cuerpo ?? null));
const uuid = new ParseUUIDPipe();

@Controller("v1")
export class ControladorExpedientes {
  constructor(
    @Inject(CASOS) private readonly casos: CasosHttp,
    @Inject(Idempotencia) private readonly idempotencia: Idempotencia,
  ) {}

  @Post("expedientes")
  crear(
    @PrincipalActual() principal: Principal,
    @Body() cuerpo: unknown,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const datos = segunContrato<{ externalPropertyId: string }>("crearExpediente", cuerpo);
    return this.idempotencia.ejecutar(principal, peticion, respuesta, huellaJson(datos), 201, () =>
      this.casos.crearExpediente.ejecutar(principal, datos),
    );
  }

  @Get("expedientes")
  listar(
    @PrincipalActual() principal: Principal,
    @Query("estado") estado?: string,
    @Query("externalPropertyId") externalPropertyId?: string,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    if (estado !== undefined && !validarEsquema("EstadoExpediente", estado).valido) {
      throw new SolicitudInvalida("estado no es un estado de expediente");
    }
    if (
      externalPropertyId !== undefined &&
      (externalPropertyId.length < 1 || externalPropertyId.length > 128)
    ) {
      throw new SolicitudInvalida("externalPropertyId debe tener entre 1 y 128 caracteres");
    }
    return this.casos.listarExpedientes.ejecutar(principal, {
      ...(estado ? { estado: estado as EstadoExpediente } : {}),
      ...(externalPropertyId ? { externalPropertyId } : {}),
      ...(cursor ? { cursor } : {}),
      limit: limite(limit),
    });
  }

  @Get("expedientes/:expedienteId")
  obtener(@PrincipalActual() principal: Principal, @Param("expedienteId", uuid) expedienteId: string) {
    return this.casos.obtenerExpediente.ejecutar(principal, expedienteId);
  }

  @Post("expedientes/:expedienteId/partes")
  agregarParte(
    @PrincipalActual() principal: Principal,
    @Param("expedienteId", uuid) expedienteId: string,
    @Body() cuerpo: unknown,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const datos = segunContrato<{
      externalUserId: string;
      rol: RolParte;
      nombreDeclarado?: string;
      identificacionDeclarada?: string;
    }>("agregarParte", cuerpo);
    return this.idempotencia.ejecutar(principal, peticion, respuesta, huellaJson(datos), 201, () =>
      this.casos.agregarParte.ejecutar(principal, expedienteId, datos),
    );
  }

  /** `multipart/form-data` con `tipo` y `archivo`; responde 202 y el resultado llega por webhook. */
  @Post("expedientes/:expedienteId/documentos")
  async subirDocumento(
    @PrincipalActual() principal: Principal,
    @Param("expedienteId", uuid) expedienteId: string,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const { campos, archivo } = await leerFormulario(peticion);
    if (!validarEsquema("TipoDocumento", campos.tipo).valido) {
      throw new PeticionFueraDeContrato(["/tipo debe ser un TipoDocumento del contrato"]);
    }
    if (!archivo) throw new PeticionFueraDeContrato(["/archivo es obligatorio"]);
    const tipo = campos.tipo as TipoDocumento;
    const huella = sha256Hex(`${tipo}:${createHash("sha256").update(archivo).digest("hex")}`);
    return this.idempotencia.ejecutar(principal, peticion, respuesta, huella, 202, () =>
      this.casos.subirDocumento.ejecutar(principal, expedienteId, { tipo, archivo }),
    );
  }
}

@Controller("v1")
export class ControladorDocumentos {
  constructor(
    @Inject(CASOS) private readonly casos: CasosHttp,
    @Inject(Idempotencia) private readonly idempotencia: Idempotencia,
  ) {}

  @Get("documentos/:documentoId/validacion")
  validacion(@PrincipalActual() principal: Principal, @Param("documentoId", uuid) documentoId: string) {
    return this.casos.obtenerValidacion.ejecutar(principal, documentoId);
  }

  /** Archivo original para verlo en el navegador (ADR 0029): sin caché y sin que el navegador adivine el tipo. */
  @Get("documentos/:documentoId/archivo")
  async archivo(
    @PrincipalActual() principal: Principal,
    @Param("documentoId", uuid) documentoId: string,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const archivo = await this.casos.obtenerArchivo.ejecutar(principal, documentoId);
    void respuesta
      .header("content-type", archivo.mime)
      .header("content-disposition", `inline; filename="${archivo.nombre}"`)
      .header("cache-control", "no-store, private")
      .header("x-content-type-options", "nosniff");
    return Buffer.from(archivo.datos);
  }

  @Post("documentos/:documentoId/revocacion")
  revocar(
    @PrincipalActual() principal: Principal,
    @Param("documentoId", uuid) documentoId: string,
    @Body() cuerpo: unknown,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const datos = segunContrato<{ motivo: string }>("revocarAtestacion", cuerpo);
    return this.idempotencia.ejecutar(principal, peticion, respuesta, huellaJson(datos), 202, () =>
      this.casos.revocarAtestacion.ejecutar(principal, documentoId, datos),
    );
  }

  @Post("validaciones/:validacionId/decision")
  decidir(
    @PrincipalActual() principal: Principal,
    @Param("validacionId", uuid) validacionId: string,
    @Body() cuerpo: unknown,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const datos = segunContrato<{ decision: DecisionHumana; motivo: string }>("decidirRevision", cuerpo);
    return this.idempotencia.ejecutar(principal, peticion, respuesta, huellaJson(datos), 200, () =>
      this.casos.decidirRevision.ejecutar(principal, validacionId, datos),
    );
  }

  @Publico()
  @Get("verificar/:hash")
  verificar(@Param("hash") hash: string) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new SolicitudInvalida("La huella debe ser 0x y 64 hex");
    return this.casos.verificarDocumento.ejecutar(hash as Hex);
  }

  @Get("auditoria")
  auditoria(
    @PrincipalActual() principal: Principal,
    @Query("entidad") entidad?: string,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    return this.casos.listarAuditoria.ejecutar(principal, {
      ...(entidad ? { entidad } : {}),
      ...(cursor ? { cursor } : {}),
      limit: limite(limit),
    });
  }

  @Post("webhooks")
  suscribir(
    @PrincipalActual() principal: Principal,
    @Body() cuerpo: unknown,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const datos = segunContrato<{ url: string; eventos: TipoEvento[] }>("suscribirWebhook", cuerpo);
    return this.idempotencia.ejecutar(principal, peticion, respuesta, huellaJson(datos), 201, () =>
      this.casos.suscribirWebhook.ejecutar(principal, datos),
    );
  }
}

/**
 * Contrato de arriendo, pagos y solicitudes (ADR 0016 y 0019). Las operaciones on-chain responden 202: el
 * desenlace llega por webhook (`contrato.*` y `pago.*`).
 */
@Controller("v1")
export class ControladorContratos {
  constructor(
    @Inject(CASOS) private readonly casos: CasosHttp,
    @Inject(Idempotencia) private readonly idempotencia: Idempotencia,
  ) {}

  @Post("expedientes/:expedienteId/contrato")
  generar(
    @PrincipalActual() principal: Principal,
    @Param("expedienteId", uuid) expedienteId: string,
    @Body() cuerpo: unknown,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const datos = segunContrato<{
      canonMensual: Dinero;
      deposito: Dinero;
      inicio: string;
      fin: string;
      diaDePago: number;
    }>("generarContrato", cuerpo);
    return this.idempotencia.ejecutar(principal, peticion, respuesta, huellaJson(datos), 201, () =>
      this.casos.generarContrato.ejecutar(principal, expedienteId, datos),
    );
  }

  @Get("contratos/:contratoId")
  obtener(@PrincipalActual() principal: Principal, @Param("contratoId", uuid) contratoId: string) {
    return this.casos.obtenerContrato.ejecutar(principal, contratoId);
  }

  @Post("contratos/:contratoId/firmas")
  firmar(
    @PrincipalActual() principal: Principal,
    @Param("contratoId", uuid) contratoId: string,
    @Body() cuerpo: unknown,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const datos = segunContrato<{ aceptaTerminos: true }>("firmarContrato", cuerpo);
    return this.idempotencia.ejecutar(principal, peticion, respuesta, huellaJson(datos), 202, () =>
      this.casos.firmarContrato.ejecutar(principal, contratoId, datos),
    );
  }

  @Get("contratos/:contratoId/pagos")
  pagos(@PrincipalActual() principal: Principal, @Param("contratoId", uuid) contratoId: string) {
    return this.casos.listarPagos.ejecutar(principal, contratoId);
  }

  @Post("contratos/:contratoId/pagos")
  registrarPago(
    @PrincipalActual() principal: Principal,
    @Param("contratoId", uuid) contratoId: string,
    @Body() cuerpo: unknown,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const datos = segunContrato<{
      periodo: string;
      monto: Dinero;
      fechaPago: string;
      referenciaExterna?: string;
    }>("registrarPago", cuerpo);
    return this.idempotencia.ejecutar(principal, peticion, respuesta, huellaJson(datos), 202, () =>
      this.casos.registrarPago.ejecutar(principal, contratoId, datos),
    );
  }

  @Post("contratos/:contratoId/activacion")
  activar(
    @PrincipalActual() principal: Principal,
    @Param("contratoId", uuid) contratoId: string,
    @Body() cuerpo: unknown,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const datos = segunContrato<{ fechaRecepcion: string; referenciaExterna: string }>(
      "activarContrato",
      cuerpo,
    );
    return this.idempotencia.ejecutar(principal, peticion, respuesta, huellaJson(datos), 202, () =>
      this.casos.activarContrato.ejecutar(principal, contratoId, datos),
    );
  }

  @Post("contratos/:contratoId/pagos-multa")
  registrarPagoMulta(
    @PrincipalActual() principal: Principal,
    @Param("contratoId", uuid) contratoId: string,
    @Body() cuerpo: unknown,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const datos = segunContrato<{ monto: Dinero; fechaPago: string; referenciaExterna?: string }>(
      "registrarPagoMulta",
      cuerpo,
    );
    return this.idempotencia.ejecutar(principal, peticion, respuesta, huellaJson(datos), 202, () =>
      this.casos.registrarPagoMulta.ejecutar(principal, contratoId, datos),
    );
  }

  @Post("contratos/:contratoId/terminacion")
  terminar(
    @PrincipalActual() principal: Principal,
    @Param("contratoId", uuid) contratoId: string,
    @Body() cuerpo: unknown,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const datos = segunContrato<{ motivo: MotivoTerminacion }>("terminarContrato", cuerpo);
    return this.idempotencia.ejecutar(principal, peticion, respuesta, huellaJson(datos), 202, () =>
      this.casos.terminarContrato.ejecutar(principal, contratoId, datos),
    );
  }

  @Post("solicitudes/:solicitudId/decision")
  decidir(
    @PrincipalActual() principal: Principal,
    @Param("solicitudId", uuid) solicitudId: string,
    @Body() cuerpo: unknown,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const datos = segunContrato<{ decision: DecisionHumana; motivo: string }>("decidirSolicitud", cuerpo);
    return this.idempotencia.ejecutar(principal, peticion, respuesta, huellaJson(datos), 200, () =>
      this.casos.decidirSolicitud.ejecutar(principal, solicitudId, datos),
    );
  }
}

/** Client credentials (RFC 6749, sección 4.4) para las cuentas de servicio; errores en el formato de OAuth. */
@Controller("v1/oauth")
export class ControladorOauth {
  constructor(@Inject(ServicioTokens) private readonly tokens: ServicioTokens) {}

  @Publico()
  @Post("token")
  @HttpCode(200)
  async token(
    @Body() cuerpo: Record<string, string> | undefined,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    void respuesta.header("cache-control", "no-store");
    try {
      if (cuerpo?.grant_type !== "client_credentials") {
        throw new ErrorOauth("unsupported_grant_type", "Solo se admite client_credentials");
      }
      const [clienteId, secreto] = credenciales(peticion, cuerpo);
      return await this.tokens.emitir(clienteId, secreto, cuerpo.scope);
    } catch (error) {
      if (!(error instanceof ErrorOauth)) throw error;
      void respuesta.status(error.codigo === "invalid_client" ? 401 : 400);
      return { error: error.codigo, error_description: error.message };
    }
  }
}

@Controller()
export class ControladorSalud {
  @Publico()
  @Get("salud")
  salud() {
    return { estado: "ok" };
  }
}

/** `Authorization: Basic` o `client_id` y `client_secret` en el cuerpo. */
function credenciales(peticion: FastifyRequest, cuerpo: Record<string, string>): [string, string] {
  const [esquema, valor] = (peticion.headers.authorization ?? "").split(" ");
  if (esquema?.toLowerCase() === "basic" && valor) {
    const texto = Buffer.from(valor, "base64").toString("utf8");
    const separador = texto.indexOf(":");
    if (separador > 0) {
      return [decodeURIComponent(texto.slice(0, separador)), decodeURIComponent(texto.slice(separador + 1))];
    }
  }
  if (cuerpo.client_id && cuerpo.client_secret) return [cuerpo.client_id, cuerpo.client_secret];
  throw new ErrorOauth("invalid_client", "Faltan las credenciales del cliente");
}

async function leerFormulario(
  peticion: FastifyRequest,
): Promise<{ campos: Record<string, string>; archivo?: Buffer }> {
  if (!peticion.isMultipart()) throw new TipoDeArchivoNoSoportado("La petición debe ser multipart/form-data");
  const campos: Record<string, string> = {};
  let archivo: Buffer | undefined;
  for await (const parte of peticion.parts()) {
    if (parte.type === "file") {
      const contenido = await parte.toBuffer();
      if (parte.fieldname === "archivo") archivo = contenido;
    } else {
      campos[parte.fieldname] = String(parte.value);
    }
  }
  return archivo ? { campos, archivo } : { campos };
}

/** Filtro de consulta opcional que debe cumplir un esquema del contrato. */
function segunEsquema<T extends string>(
  esquema: string,
  nombre: string,
  valor: string | undefined,
): T | undefined {
  if (valor === undefined) return undefined;
  if (!validarEsquema(esquema, valor).valido) throw new SolicitudInvalida(`${nombre} no es un ${esquema}`);
  return valor as T;
}

/** Catálogo de inmuebles y postulaciones (ADR 0028). */
@Controller("v1")
export class ControladorCatalogo {
  constructor(
    @Inject(CASOS) private readonly casos: CasosHttp,
    @Inject(Idempotencia) private readonly idempotencia: Idempotencia,
  ) {}

  @Get("inmuebles")
  listarInmuebles(
    @PrincipalActual() principal: Principal,
    @Query("propios") propios?: string,
    @Query("tipo") tipo?: string,
    @Query("estado") estado?: string,
    @Query("canonMaximo") canonMaximo?: string,
    @Query("habitacionesMinimas") habitacionesMinimas?: string,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    if (propios !== undefined && propios !== "true" && propios !== "false") {
      throw new SolicitudInvalida("propios debe ser true o false");
    }
    if (canonMaximo !== undefined && !/^\d+(\.\d{1,2})?$/.test(canonMaximo)) {
      throw new SolicitudInvalida("canonMaximo debe ser un monto en USD");
    }
    const habitaciones = habitacionesMinimas === undefined ? undefined : Number(habitacionesMinimas);
    if (
      habitaciones !== undefined &&
      (!Number.isInteger(habitaciones) || habitaciones < 0 || habitaciones > 10)
    ) {
      throw new SolicitudInvalida("habitacionesMinimas debe ser un entero entre 0 y 10");
    }
    const tipoValido = segunEsquema<TipoInmueble>("TipoInmueble", "tipo", tipo);
    const estadoValido = segunEsquema<EstadoInmueble>("EstadoInmueble", "estado", estado);
    return this.casos.listarInmuebles.ejecutar(principal, {
      propios: propios === "true",
      ...(tipoValido ? { tipo: tipoValido } : {}),
      ...(estadoValido ? { estado: estadoValido } : {}),
      ...(canonMaximo ? { canonMaximo } : {}),
      ...(habitaciones !== undefined ? { habitacionesMinimas: habitaciones } : {}),
      ...(cursor ? { cursor } : {}),
      limit: limite(limit),
    });
  }

  @Post("inmuebles")
  publicar(
    @PrincipalActual() principal: Principal,
    @Body() cuerpo: unknown,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const datos = segunContrato<PublicacionInmueble>("publicarInmueble", cuerpo);
    return this.idempotencia.ejecutar(principal, peticion, respuesta, huellaJson(datos), 201, () =>
      this.casos.publicarInmueble.ejecutar(principal, datos),
    );
  }

  @Get("inmuebles/:inmuebleId")
  obtenerInmueble(@PrincipalActual() principal: Principal, @Param("inmuebleId", uuid) inmuebleId: string) {
    return this.casos.obtenerInmueble.ejecutar(principal, inmuebleId);
  }

  @Post("inmuebles/:inmuebleId/estado")
  cambiarEstado(
    @PrincipalActual() principal: Principal,
    @Param("inmuebleId", uuid) inmuebleId: string,
    @Body() cuerpo: unknown,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const datos = segunContrato<{ estado: EstadoInmueble }>("cambiarEstadoInmueble", cuerpo);
    return this.idempotencia.ejecutar(principal, peticion, respuesta, huellaJson(datos), 200, () =>
      this.casos.cambiarEstadoInmueble.ejecutar(principal, inmuebleId, datos.estado),
    );
  }

  @Post("inmuebles/:inmuebleId/postulaciones")
  postular(
    @PrincipalActual() principal: Principal,
    @Param("inmuebleId", uuid) inmuebleId: string,
    @Body() cuerpo: unknown,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const datos = segunContrato<DatosPostulacion>("postular", cuerpo);
    return this.idempotencia.ejecutar(principal, peticion, respuesta, huellaJson(datos), 201, () =>
      this.casos.postular.ejecutar(principal, inmuebleId, datos),
    );
  }

  @Get("postulaciones")
  listarPostulaciones(
    @PrincipalActual() principal: Principal,
    @Query("inmuebleId") inmuebleId?: string,
    @Query("estado") estado?: string,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    if (
      inmuebleId !== undefined &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(inmuebleId)
    ) {
      throw new SolicitudInvalida("inmuebleId debe ser un UUID");
    }
    const estadoValido = segunEsquema<EstadoPostulacion>("EstadoPostulacion", "estado", estado);
    return this.casos.listarPostulaciones.ejecutar(principal, {
      ...(inmuebleId ? { inmuebleId } : {}),
      ...(estadoValido ? { estado: estadoValido } : {}),
      ...(cursor ? { cursor } : {}),
      limit: limite(limit),
    });
  }

  @Get("postulaciones/:postulacionId")
  obtenerPostulacion(
    @PrincipalActual() principal: Principal,
    @Param("postulacionId", uuid) postulacionId: string,
  ) {
    return this.casos.obtenerPostulacion.ejecutar(principal, postulacionId);
  }

  @Post("postulaciones/:postulacionId/decision")
  decidir(
    @PrincipalActual() principal: Principal,
    @Param("postulacionId", uuid) postulacionId: string,
    @Body() cuerpo: unknown,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const datos = segunContrato<{ decision: "ACEPTADA" | "RECHAZADA"; motivo?: string }>(
      "decidirPostulacion",
      cuerpo,
    );
    return this.idempotencia.ejecutar(principal, peticion, respuesta, huellaJson(datos), 200, () =>
      this.casos.decidirPostulacion.ejecutar(principal, postulacionId, datos),
    );
  }

  @Post("postulaciones/:postulacionId/retiro")
  retirar(
    @PrincipalActual() principal: Principal,
    @Param("postulacionId", uuid) postulacionId: string,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    return this.idempotencia.ejecutar(principal, peticion, respuesta, huellaJson(null), 200, () =>
      this.casos.retirarPostulacion.ejecutar(principal, postulacionId),
    );
  }
}
