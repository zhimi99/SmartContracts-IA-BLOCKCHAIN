import type {
  Contrato,
  Dinero,
  Documento,
  EstadoExpediente,
  Expediente,
  GenerarContrato,
  Hallazgo,
  Parte,
  RolParte,
  TipoDocumento,
  Validacion,
  Vencimiento,
} from "@gobernanza/sdk";
import {
  type ContratoSimulado,
  type DocumentoSimulado,
  type EstadoSimulador,
  type ExpedienteSimulado,
  estadoVacio,
  type PagoSimulado,
  type Tarea,
  USUARIOS_SIMULADOS,
  type UsuarioSimulado,
} from "./estado";

/** Documentos obligatorios de la política v1 de la API (apps/api/src/domain/politica.ts), copiados para simular. */
const OBLIGATORIOS: Record<RolParte, TipoDocumento[]> = {
  ARRENDADOR: ["CEDULA", "CERTIFICADO_PROPIEDAD"],
  ARRENDATARIO: ["CEDULA", "ROL_DE_PAGOS"],
  GARANTE: ["CEDULA", "ROL_DE_PAGOS"],
};
const DIAS_GRACIA = 5;
const DIA_MS = 86_400_000;
const MULTA_BPS = 500n;
const LEASE_MANAGER = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
/** Cambia con el formato o con los datos sembrados: un navegador con datos anteriores vuelve a sembrar. */
const CLAVE_ALMACEN = "gobernanza.simulador.v3";
const CLAVES_ANTERIORES = ["gobernanza.simulador.v1", "gobernanza.simulador.v2"];

class Problema extends Error {
  constructor(
    readonly status: number,
    readonly titulo: string,
    readonly detalle?: string,
  ) {
    super(titulo);
  }
}

const hex = (bytes: number) =>
  `0x${Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("")}`;

async function sha256(datos: BufferSource | string): Promise<string> {
  const bytes = typeof datos === "string" ? new TextEncoder().encode(datos) : datos;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return `0x${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

const aCentavos = (d: Dinero) => BigInt(Math.round(Number(d.monto) * 100));
const aDinero = (c: bigint): Dinero => ({ monto: (Number(c) / 100).toFixed(2), moneda: "USD" });
const dia = (fecha: Date) => fecha.toISOString().slice(0, 10);

function calendario(inicio: string, fin: string, diaDePago: number): Vencimiento[] {
  const resultado: Vencimiento[] = [];
  const cursor = new Date(`${inicio}T00:00:00Z`);
  cursor.setUTCDate(1);
  const limite = new Date(`${fin}T00:00:00Z`);
  const primero = new Date(`${inicio}T00:00:00Z`);
  while (cursor < limite && resultado.length < 120) {
    const periodo = cursor.toISOString().slice(0, 7);
    const vence = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), diaDePago));
    if (vence < primero) vence.setUTCMonth(vence.getUTCMonth() + 1);
    resultado.push({ periodo, vence: dia(vence) });
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return resultado;
}

/** Evento de la bitácora sembrada, con la fecha en que habría ocurrido. */
interface Hito {
  readonly cuando: Date;
  readonly usuario: UsuarioSimulado | null;
  readonly accion: string;
  readonly entidad: string;
}

export interface OpcionesSimulador {
  /** Milisegundos que tarda cada paso asíncrono (IA, oráculo). */
  readonly retardoMs?: number;
  /** Guardar el estado en `localStorage` para sobrevivir a una recarga. */
  readonly persistir?: boolean;
}

/**
 * Simulador de la API v1 para la consola de demostración: responde como `openapi.yaml`, con la IA y el oráculo
 * simulados por temporizadores. Las reglas son las mínimas para recorrer el flujo; la API real es la que manda.
 */
export class SimuladorApi {
  private estado: EstadoSimulador;
  private readonly retardoMs: number;
  private readonly persistir: boolean;
  private siembra: Promise<void> | null = null;

  constructor(opciones: OpcionesSimulador = {}) {
    this.retardoMs = opciones.retardoMs ?? 1500;
    this.persistir = opciones.persistir ?? true;
    this.estado = { ...estadoVacio(), ...this.cargar() };
    for (const tarea of this.estado.tareas) this.agendar(tarea);
  }

  readonly fetch = async (peticion: Request): Promise<Response> => {
    try {
      const cuerpo = await this.atender(peticion);
      this.guardar();
      const status = peticion.method === "POST" ? (cuerpo.status ?? 200) : 200;
      return Response.json(cuerpo.datos, { status });
    } catch (error) {
      if (error instanceof Problema) {
        return new Response(
          JSON.stringify({
            type: "about:blank",
            title: error.titulo,
            status: error.status,
            detail: error.detalle,
          }),
          { status: error.status, headers: { "content-type": "application/problem+json" } },
        );
      }
      throw error;
    }
  };

  reiniciar(): void {
    this.estado = estadoVacio();
    this.guardar();
  }

  /**
   * Datos sintéticos de partida, con historial: seis expedientes que cubren los desenlaces del flujo (arriendo
   * terminado, en mora, activo, listo para contratar, en revisión humana y con un documento rechazado), tres
   * contratos, sus pagos y diez hitos en la bitácora con fechas pasadas. Ningún listado supera los diez registros.
   */
  sembrar(): Promise<void> {
    // Una sola siembra a la vez: el ingreso y la verificación pública pueden pedirla al mismo tiempo.
    this.siembra ??= this.sembrarDatos().finally(() => {
      this.siembra = null;
    });
    return this.siembra;
  }

  private async sembrarDatos(): Promise<void> {
    if (this.estado.expedientes.length > 0) return;
    const [admin, arrendador, arrendatario] = USUARIOS_SIMULADOS as [
      UsuarioSimulado,
      UsuarioSimulado,
      UsuarioSimulado,
    ];
    const ahora = Date.now();
    const hace = (dias: number) => new Date(ahora - dias * DIA_MS);
    const mesesAtras = (meses: number) => {
      const hoy = new Date(ahora);
      return new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() - meses, 1));
    };
    const hitos: Hito[] = [];
    const abrir = async (inmueble: string, cuando: Date) => {
      const e = await this.nuevoExpediente(arrendador, inmueble, cuando);
      this.parte(e, arrendatario.id, "ARRENDATARIO", cuando);
      hitos.push({ cuando, usuario: arrendador, accion: "expediente.creado", entidad: `expediente:${e.id}` });
      return e;
    };
    const completo = async (e: ExpedienteSimulado, cuando: Date) => {
      for (const rol of ["ARRENDADOR", "ARRENDATARIO"] as const) {
        for (const tipo of OBLIGATORIOS[rol]) await this.documentoTerminado(e, rol, tipo, "ATESTADO", cuando);
      }
      e.estado = "APROBADO";
      e.actualizadoEn = cuando.toISOString();
    };
    /** Contrato activo desde `inicio`, firmado por ambas partes unos días antes. */
    const contratar = (e: ExpedienteSimulado, inicio: Date, canon: string, deposito: string) => {
      const fin = new Date(Date.UTC(inicio.getUTCFullYear() + 1, inicio.getUTCMonth(), 1));
      const contrato = this.nuevoContrato(e.id, {
        canonMensual: { monto: canon, moneda: "USD" },
        deposito: { monto: deposito, moneda: "USD" },
        inicio: dia(inicio),
        fin: dia(fin),
        diaDePago: 5,
      });
      const firmadoEn = new Date(inicio.getTime() - 2 * DIA_MS).toISOString();
      contrato.estado = "ACTIVO";
      contrato.firmas = [
        { rol: "ARRENDADOR", firmadoEn, txHash: hex(32) },
        { rol: "ARRENDATARIO", firmadoEn, txHash: hex(32) },
      ];
      e.estado = "CONTRATADO";
      return contrato;
    };
    /** Pago ya registrado on-chain; con `diasTarde` fuera del plazo de gracia suma la multa a la deuda. */
    const pagar = (contrato: ContratoSimulado, v: Vencimiento, diasTarde = 0) => {
      const multa = diasTarde > DIAS_GRACIA ? (aCentavos(contrato.canonMensual) * MULTA_BPS) / 10_000n : 0n;
      this.estado.pagos.push({
        id: crypto.randomUUID(),
        contratoId: contrato.id,
        periodo: v.periodo,
        vence: v.vence,
        fechaPago: dia(new Date(Date.parse(v.vence) + diasTarde * DIA_MS)),
        monto: contrato.canonMensual,
        multa: aDinero(multa),
        estado: "REGISTRADO",
        txHash: hex(32),
      });
      contrato.onChain = {
        ...contrato.onChain,
        periodosPagados: (contrato.onChain?.periodosPagados ?? 0) + 1,
        deuda: aDinero(aCentavos(contrato.onChain?.deuda ?? aDinero(0n)) + multa),
      };
    };
    const vencidos = (contrato: ContratoSimulado, hasta: number) =>
      (contrato.calendario ?? []).filter((v) => Date.parse(v.vence) <= hasta);

    // 1. Arriendo terminado por mutuo acuerdo hace nueve días, con todos sus pagos al día.
    const inicioTerminado = mesesAtras(4);
    const terminado = await abrir("bemani-torre-a-402", new Date(inicioTerminado.getTime() - 6 * DIA_MS));
    await completo(terminado, new Date(inicioTerminado.getTime() - 4 * DIA_MS));
    const contratoTerminado = contratar(terminado, inicioTerminado, "520.00", "1040.00");
    for (const v of vencidos(contratoTerminado, hace(9).getTime())) pagar(contratoTerminado, v);
    contratoTerminado.estado = "TERMINADO";
    terminado.estado = "CERRADO";
    terminado.actualizadoEn = hace(9).toISOString();
    hitos.push({
      cuando: hace(9),
      usuario: null,
      accion: "contrato.terminado",
      entidad: `contrato:${contratoTerminado.id}`,
    });

    // 2. Arriendo en mora: un pago al día, uno tardío con multa y el último período vencido sin pagar.
    const inicioMora = mesesAtras(3);
    const moroso = await abrir("bemani-torre-c-305", new Date(inicioMora.getTime() - 8 * DIA_MS));
    await completo(moroso, new Date(inicioMora.getTime() - 5 * DIA_MS));
    const contratoMoroso = contratar(moroso, inicioMora, "380.00", "760.00");
    const fueraDeGracia = vencidos(contratoMoroso, ahora - (DIAS_GRACIA + 1) * DIA_MS);
    const impago = fueraDeGracia.pop();
    for (const [i, v] of fueraDeGracia.entries()) {
      pagar(contratoMoroso, v, i === fueraDeGracia.length - 1 ? 9 : 0);
    }
    if (impago) {
      const enMora = new Date(Date.parse(impago.vence) + (DIAS_GRACIA + 1) * DIA_MS);
      contratoMoroso.estado = "EN_MORA";
      moroso.actualizadoEn = enMora.toISOString();
      hitos.push({
        cuando: enMora,
        usuario: null,
        accion: "contrato.en_mora",
        entidad: `contrato:${contratoMoroso.id}`,
      });
    }

    // 3. Arriendo activo con su primer pago: el que recorre el guion de la demo.
    const activo = await abrir("bemani-torre-a-101", hace(40));
    await completo(activo, hace(38));
    const inicioActivo = new Date(Date.UTC(hace(35).getUTCFullYear(), hace(35).getUTCMonth(), 1));
    const contrato = contratar(activo, inicioActivo, "450.00", "900.00");
    const primerPeriodo = contrato.calendario?.[0];
    if (primerPeriodo) pagar(contrato, primerPeriodo);
    hitos.push({
      cuando: hace(33),
      usuario: admin,
      accion: "contrato.activado",
      entidad: `contrato:${contrato.id}`,
    });

    // 4. Expediente aprobado, listo para generar el contrato.
    await completo(await abrir("bemani-torre-d-110", hace(6)), hace(5));

    // 5. Expediente con un rol de pagos en revisión humana.
    const enRevision = await abrir("bemani-torre-b-204", hace(3));
    await this.documentoTerminado(enRevision, "ARRENDADOR", "CEDULA", "ATESTADO", hace(2));
    await this.documentoTerminado(enRevision, "ARRENDADOR", "CERTIFICADO_PROPIEDAD", "ATESTADO", hace(2));
    await this.documentoTerminado(enRevision, "ARRENDATARIO", "CEDULA", "ATESTADO", hace(1));
    await this.documentoTerminado(enRevision, "ARRENDATARIO", "ROL_DE_PAGOS", "REVISION_HUMANA", hace(1));
    enRevision.estado = "EN_VALIDACION";

    // 6. Expediente con una cédula que el motor IA rechazó por indicios de manipulación.
    const conFraude = await abrir("bemani-casa-12", hace(2));
    await this.documentoTerminado(conFraude, "ARRENDADOR", "CEDULA", "ATESTADO", hace(2));
    const rechazado = await this.documentoTerminado(
      conFraude,
      "ARRENDATARIO",
      "CEDULA",
      "RECHAZADO",
      hace(1),
    );
    conFraude.estado = "EN_VALIDACION";
    if (rechazado) {
      hitos.push({
        cuando: hace(1),
        usuario: null,
        accion: "documento.rechazado",
        entidad: `documento:${rechazado.id}`,
      });
    }

    // La bitácora se rehace en orden cronológico: cada hito enlaza con el hash del anterior.
    this.estado.bitacora = [];
    for (const h of hitos.sort((x, y) => x.cuando.getTime() - y.cuando.getTime())) {
      await this.registrar(h.usuario, h.accion, h.entidad, h.cuando);
    }
    this.guardar();
  }

  // --- Enrutamiento ------------------------------------------------------------------------------------------

  private async atender(peticion: Request): Promise<{ datos: unknown; status?: number }> {
    const url = new URL(peticion.url);
    const ruta = url.pathname.replace(/^.*?(\/v1\/|\/salud$)/, "$1");
    const metodo = peticion.method;
    if (ruta === "/salud") return { datos: { estado: "ok", simulado: true } };
    const publica = /^\/v1\/verificar\/([^/]+)$/.exec(ruta);
    if (metodo === "GET" && publica) {
      // Llega sin sesión, quizá desde otro dispositivo que leyó el QR: los datos de partida deben existir.
      await this.sembrar();
      return { datos: this.verificar(publica[1] ?? "") };
    }

    const usuario = this.usuarioDe(peticion);
    const json = async () => (await peticion.json()) as Record<string, unknown>;
    type Manejador = (
      id: string,
    ) => Promise<{ datos: unknown; status?: number }> | { datos: unknown; status?: number };
    const rutas: Array<[string, string, Manejador]> = [
      ["GET", "/v1/expedientes", () => ({ datos: this.listarExpedientes(usuario, url) })],
      [
        "POST",
        "/v1/expedientes",
        async () => ({ datos: await this.crearExpediente(usuario, await json()), status: 201 }),
      ],
      [
        "GET",
        "/v1/expedientes/:id",
        (id) => ({ datos: this.vistaExpediente(this.expedienteLegible(usuario, id)) }),
      ],
      [
        "POST",
        "/v1/expedientes/:id/partes",
        async (id) => ({ datos: await this.agregarParte(usuario, id, await json()), status: 201 }),
      ],
      [
        "POST",
        "/v1/expedientes/:id/documentos",
        async (id) => ({ datos: await this.subir(usuario, id, await peticion.formData()), status: 202 }),
      ],
      ["GET", "/v1/documentos/:id/validacion", (id) => ({ datos: this.validacionDe(usuario, id) })],
      [
        "POST",
        "/v1/validaciones/:id/decision",
        async (id) => ({ datos: await this.decidirRevision(usuario, id, await json()) }),
      ],
      [
        "POST",
        "/v1/documentos/:id/revocacion",
        async (id) => ({ datos: await this.revocar(usuario, id), status: 202 }),
      ],
      [
        "POST",
        "/v1/expedientes/:id/contrato",
        async (id) => ({
          datos: await this.generarContrato(usuario, id, (await json()) as unknown as GenerarContrato),
          status: 201,
        }),
      ],
      ["GET", "/v1/contratos/:id", (id) => ({ datos: this.vistaContrato(this.contrato(id)) })],
      [
        "POST",
        "/v1/contratos/:id/firmas",
        async (id) => ({ datos: await this.firmar(usuario, id), status: 202 }),
      ],
      [
        "POST",
        "/v1/contratos/:id/activacion",
        async (id) => ({ datos: await this.activar(usuario, id), status: 202 }),
      ],
      [
        "GET",
        "/v1/contratos/:id/pagos",
        (id) => ({
          datos: {
            items: this.estado.pagos.filter((x) => x.contratoId === id).map(({ contratoId: _, ...x }) => x),
          },
        }),
      ],
      [
        "POST",
        "/v1/contratos/:id/pagos",
        async (id) => ({ datos: await this.pagar(usuario, id, await json()), status: 202 }),
      ],
      [
        "POST",
        "/v1/contratos/:id/pagos-multa",
        async (id) => ({ datos: await this.pagarMulta(usuario, id, await json()), status: 202 }),
      ],
      [
        "POST",
        "/v1/contratos/:id/terminacion",
        async (id) => ({ datos: await this.terminar(usuario, id, await json()), status: 202 }),
      ],
      [
        "POST",
        "/v1/solicitudes/:id/decision",
        async (id) => ({ datos: await this.decidirSolicitud(usuario, id, await json()) }),
      ],
      ["GET", "/v1/auditoria", () => ({ datos: this.auditoria(usuario, url) })],
    ];
    for (const [verbo, patron, manejar] of rutas) {
      const coincide = new RegExp(`^${patron.replace(":id", "([^/]+)")}$`).exec(ruta);
      if (verbo === metodo && coincide) return manejar(coincide[1] ?? "");
    }
    throw new Problema(404, "No encontrado", `${metodo} ${ruta} no existe en el simulador`);
  }

  private async crearExpediente(usuario: UsuarioSimulado, datos: Record<string, unknown>) {
    if (usuario.rol !== "ADMIN" && usuario.rol !== "ARRENDADOR") {
      throw new Problema(403, "Prohibido", "Solo un administrador o un arrendador pueden crear expedientes");
    }
    return this.vistaExpediente(await this.nuevoExpediente(usuario, String(datos.externalPropertyId ?? "")));
  }

  private async agregarParte(usuario: UsuarioSimulado, expedienteId: string, datos: Record<string, unknown>) {
    const e = this.expedienteLegible(usuario, expedienteId);
    const esArrendador = e.partes.some((x) => x.externalUserId === usuario.id && x.rol === "ARRENDADOR");
    if (usuario.rol !== "ADMIN" && !esArrendador) {
      throw new Problema(
        403,
        "Prohibido",
        "Solo el arrendador del expediente o un administrador pueden agregar partes",
      );
    }
    const rol = datos.rol as RolParte;
    if (e.partes.some((x) => x.externalUserId === datos.externalUserId)) {
      throw new Problema(409, "Conflicto", "El usuario ya es parte del expediente");
    }
    if (rol !== "GARANTE" && e.partes.some((x) => x.rol === rol)) {
      throw new Problema(409, "Conflicto", `El expediente ya tiene ${rol.toLowerCase()}`);
    }
    const parte = this.parte(e, String(datos.externalUserId), rol);
    await this.registrar(usuario, "parte.agregada", `expediente:${e.id}`);
    return parte;
  }

  private usuarioDe(peticion: Request): UsuarioSimulado {
    const token = (peticion.headers.get("authorization") ?? "").replace(/^Bearer /, "");
    const usuario = USUARIOS_SIMULADOS.find((u) => token === `simulado.${u.rol}`);
    if (!usuario) throw new Problema(401, "No autenticado", "Falta el token de un usuario simulado");
    return usuario;
  }

  // --- Expedientes y documentos -----------------------------------------------------------------------------

  private async nuevoExpediente(usuario: UsuarioSimulado, inmueble: string, cuando = new Date()) {
    if (!inmueble) throw new Problema(400, "Petición fuera de contrato", "externalPropertyId es obligatorio");
    const e: ExpedienteSimulado = {
      id: crypto.randomUUID(),
      externalPropertyId: inmueble,
      estado: "ABIERTO",
      policyVersion: 1,
      partes: [],
      creadoPor: `usuario:${usuario.id}`,
      creadoEn: cuando.toISOString(),
      actualizadoEn: cuando.toISOString(),
    };
    if (usuario.rol === "ARRENDADOR") this.parte(e, usuario.id, "ARRENDADOR", cuando);
    this.estado.expedientes.push(e);
    await this.registrar(usuario, "expediente.creado", `expediente:${e.id}`);
    return e;
  }

  private parte(e: ExpedienteSimulado, externalUserId: string, rol: RolParte, _cuando = new Date()): Parte {
    const parte: Parte = { id: crypto.randomUUID(), externalUserId, rol, direccion: hex(20) };
    e.partes = [...e.partes, parte];
    return parte;
  }

  private legible(usuario: UsuarioSimulado, e: ExpedienteSimulado): boolean {
    return (
      usuario.rol === "ADMIN" ||
      usuario.rol === "AUDITOR" ||
      e.creadoPor === `usuario:${usuario.id}` ||
      e.partes.some((p) => p.externalUserId === usuario.id)
    );
  }

  private expedienteLegible(usuario: UsuarioSimulado, id: string): ExpedienteSimulado {
    const e = this.estado.expedientes.find((x) => x.id === id);
    if (!e) throw new Problema(404, "No encontrado", "El expediente no existe");
    if (!this.legible(usuario, e)) throw new Problema(403, "Prohibido", "No participa en este expediente");
    return e;
  }

  private vistaExpediente(e: ExpedienteSimulado): Expediente {
    const { creadoPor: _, creadoEn: __, actualizadoEn: ___, ...resto } = e;
    return {
      ...resto,
      documentos: this.estado.documentos
        .filter((d) => d.expedienteId === e.id)
        .map(({ expedienteId: _e, nombreArchivo: _n, ...d }) => d),
      contratoId: this.estado.contratos.find((c) => c.expedienteId === e.id)?.id ?? null,
    };
  }

  private listarExpedientes(usuario: UsuarioSimulado, url: URL) {
    const estado = url.searchParams.get("estado");
    const inmueble = url.searchParams.get("externalPropertyId");
    const items = this.estado.expedientes
      .filter((e) => this.legible(usuario, e))
      .filter((e) => !estado || e.estado === estado)
      .filter((e) => !inmueble || e.externalPropertyId === inmueble)
      .sort((a, b) => b.creadoEn.localeCompare(a.creadoEn))
      .map((e) => {
        const porEstado: Record<string, number> = {};
        const docs = this.estado.documentos.filter((d) => d.expedienteId === e.id);
        for (const d of docs) porEstado[d.estado] = (porEstado[d.estado] ?? 0) + 1;
        const { creadoPor: _, ...resto } = e;
        return {
          ...resto,
          documentos: { total: docs.length, porEstado },
          contratoId: this.estado.contratos.find((c) => c.expedienteId === e.id)?.id ?? null,
        };
      });
    return { items, nextCursor: null };
  }

  private async subir(
    usuario: UsuarioSimulado,
    expedienteId: string,
    formulario: FormData,
  ): Promise<Documento> {
    const e = this.expedienteLegible(usuario, expedienteId);
    const parte = e.partes.find((p) => p.externalUserId === usuario.id);
    if (!parte) throw new Problema(403, "Prohibido", "Solo las partes suben sus propios documentos");
    const tipo = formulario.get("tipo") as TipoDocumento;
    const archivo = formulario.get("archivo");
    if (!(archivo instanceof Blob)) throw new Problema(400, "Petición fuera de contrato", "Falta el archivo");
    const vigente = this.estado.documentos.find(
      (d) => d.parteId === parte.id && d.tipo === tipo && !["RECHAZADO", "REVOCADO"].includes(d.estado),
    );
    if (vigente) throw new Problema(409, "Conflicto", "Ya tiene un documento vigente de ese tipo");
    const contenido = await archivo.arrayBuffer();
    const sha = await sha256(contenido);
    const documento: DocumentoSimulado = {
      id: crypto.randomUUID(),
      expedienteId,
      parteId: parte.id,
      tipo,
      estado: "RECIBIDO",
      sha256: sha,
      huella: await sha256(`${hex(32)}${sha.slice(2)}`),
      creadoEn: new Date().toISOString(),
      nombreArchivo: archivo instanceof File ? archivo.name : "documento",
    };
    this.estado.documentos.push(documento);
    if (e.estado === "ABIERTO") e.estado = "EN_VALIDACION";
    await this.registrar(usuario, "documento.recibido", `documento:${documento.id}`);
    this.programar(1, "documento.procesar", { documentoId: documento.id });
    this.programar(2.5, "documento.validar", { documentoId: documento.id });
    const { expedienteId: _e, nombreArchivo: _n, ...vista } = documento;
    return vista;
  }

  private async validarConIa(documento: DocumentoSimulado) {
    {
      const decision = this.decisionIa(documento.nombreArchivo);
      this.estado.validaciones.push(this.validacion(documento, decision));
      documento.estado = decision === "APROBADO" ? "APROBADO" : decision;
      if (decision === "RECHAZADO")
        documento.motivoRechazo = "El motor IA detectó indicios de manipulación del documento";
      await this.registrar(
        null,
        `documento.${decision === "APROBADO" ? "validado" : decision === "RECHAZADO" ? "rechazado" : "requiere_revision"}`,
        `documento:${documento.id}`,
      );
      if (decision === "APROBADO") this.programar(1.5, "documento.atestar", { documentoId: documento.id });
    }
  }

  /** La IA simulada decide por el nombre del archivo: «fraude» o «rechazo» rechazan; «dudoso» o «revision» lo envían a revisión. */
  private decisionIa(nombre: string): Validacion["decision"] {
    const n = nombre.toLowerCase();
    if (/fraude|rechazo|alterad/.test(n)) return "RECHAZADO";
    if (/dudoso|revision|borroso/.test(n)) return "REVISION_HUMANA";
    return "APROBADO";
  }

  private validacion(documento: DocumentoSimulado, decision: Validacion["decision"]): Validacion {
    const hallazgos: Hallazgo[] =
      decision === "APROBADO"
        ? [
            {
              campo: "documento",
              severidad: "INFO",
              mensaje: "Sin indicios forenses de manipulación (ELA y metadatos)",
              confianza: 0.97,
            },
          ]
        : decision === "REVISION_HUMANA"
          ? [
              {
                campo: "ingresoMensual",
                severidad: "ADVERTENCIA",
                mensaje: "El NER verificador no confirma el valor leído por el VLM",
                confianza: 0.58,
              },
              {
                campo: "documento",
                severidad: "INFO",
                mensaje: "Imagen con baja resolución: 140 ppp",
                confianza: 0.9,
              },
            ]
          : [
              {
                campo: "documento",
                severidad: "ERROR",
                mensaje: "Indicio forense: regiones con niveles de error de compresión distintos",
                confianza: 0.91,
              },
              {
                campo: "cedula",
                severidad: "ERROR",
                mensaje: "El dígito verificador de la cédula no es válido",
                confianza: 0.99,
              },
            ];
    const campos: Record<TipoDocumento, Record<string, string>> = {
      CEDULA: {
        nombreCompleto: "PERSONA SINTÉTICA DE PRUEBA",
        cedula: "1710034065",
        fechaNacimiento: "1990-04-12",
      },
      CERTIFICADO_PROPIEDAD: {
        propietario: "PERSONA SINTÉTICA DE PRUEBA",
        predio: "BEMANI-TA-101",
        registro: "RP-2026-000123",
      },
      ROL_DE_PAGOS: { empleador: "EMPRESA SINTÉTICA S.A.", ingresoMensual: "1450.00", periodo: "2026-10" },
      CONTRATO_ARRIENDO: { canonMensual: "450.00", inicio: "2026-11-01" },
      PLANILLA_SERVICIOS: { proveedor: "EMPRESA ELÉCTRICA SINTÉTICA", direccion: "BEMANI, TORRE A" },
    };
    return {
      id: crypto.randomUUID(),
      documentoId: documento.id,
      decision,
      score: decision === "APROBADO" ? 0.95 : decision === "REVISION_HUMANA" ? 0.71 : 0.22,
      hallazgos,
      camposExtraidos: campos[documento.tipo],
      modelVersion: "simulado · qwen2.5vl:7b + BETO NER · política v3",
      revisionHumana: null,
    };
  }

  private async atestar(documento: DocumentoSimulado) {
    documento.estado = "ATESTADO";
    documento.atestacion = {
      easUid: hex(32),
      txHash: hex(32),
      atestadaEn: new Date().toISOString(),
      revocada: false,
    };
    await this.registrar(null, "documento.atestado", `documento:${documento.id}`);
    this.recalcular(documento.expedienteId);
  }

  private recalcular(expedienteId: string) {
    const e = this.estado.expedientes.find((x) => x.id === expedienteId);
    if (!e || !["ABIERTO", "EN_VALIDACION", "APROBADO"].includes(e.estado)) return;
    const docs = this.estado.documentos.filter((d) => d.expedienteId === expedienteId);
    const roles = new Set(e.partes.map((p) => p.rol));
    const completo =
      roles.has("ARRENDADOR") &&
      roles.has("ARRENDATARIO") &&
      e.partes.every((p) =>
        OBLIGATORIOS[p.rol].every((t) =>
          docs.some((d) => d.parteId === p.id && d.tipo === t && d.estado === "ATESTADO"),
        ),
      );
    const nuevo: EstadoExpediente = completo ? "APROBADO" : docs.length === 0 ? "ABIERTO" : "EN_VALIDACION";
    e.estado = nuevo;
    e.actualizadoEn = new Date().toISOString();
  }

  private validacionDe(usuario: UsuarioSimulado, documentoId: string): Validacion {
    const documento = this.estado.documentos.find((d) => d.id === documentoId);
    if (!documento) throw new Problema(404, "No encontrado", "El documento no existe");
    const e = this.expedienteLegible(usuario, documento.expedienteId);
    const esDueno = e.partes.some((p) => p.id === documento.parteId && p.externalUserId === usuario.id);
    if (usuario.rol !== "ADMIN" && !esDueno)
      throw new Problema(
        403,
        "Prohibido",
        "Solo el dueño del documento y el administrador ven la validación",
      );
    const v = this.estado.validaciones.filter((x) => x.documentoId === documentoId).at(-1);
    if (!v) throw new Problema(404, "No encontrado", "La validación todavía no termina");
    return v;
  }

  private async decidirRevision(
    usuario: UsuarioSimulado,
    validacionId: string,
    datos: Record<string, unknown>,
  ) {
    if (usuario.rol !== "ADMIN")
      throw new Problema(403, "Prohibido", "Solo un administrador resuelve revisiones");
    const v = this.estado.validaciones.find((x) => x.id === validacionId);
    const documento = this.estado.documentos.find((d) => d.id === v?.documentoId);
    if (!v || !documento) throw new Problema(404, "No encontrado", "La validación no existe");
    if (documento.estado !== "REVISION_HUMANA")
      throw new Problema(409, "Conflicto", "El documento no está en revisión");
    const decision = datos.decision as "APROBADO" | "RECHAZADO";
    v.revisionHumana = { decision, motivo: String(datos.motivo ?? ""), adminId: usuario.id };
    await this.registrar(
      usuario,
      `revision.${decision === "APROBADO" ? "aprobada" : "rechazada"}`,
      `documento:${documento.id}`,
    );
    if (decision === "APROBADO") {
      documento.estado = "APROBADO";
      this.programar(1.5, "documento.atestar", { documentoId: documento.id });
    } else {
      documento.estado = "RECHAZADO";
      documento.motivoRechazo = "Rechazado en la revisión humana";
    }
    return v;
  }

  private async revocar(usuario: UsuarioSimulado, documentoId: string) {
    if (usuario.rol !== "ADMIN")
      throw new Problema(403, "Prohibido", "Solo un administrador revoca atestaciones");
    const documento = this.estado.documentos.find((d) => d.id === documentoId);
    if (!documento?.atestacion || documento.estado !== "ATESTADO")
      throw new Problema(409, "Conflicto", "El documento no está atestado");
    await this.registrar(usuario, "revocacion.solicitada", `documento:${documento.id}`);
    this.programar(1.5, "documento.revocar", { documentoId: documento.id });
    const { expedienteId: _e, nombreArchivo: _n, ...vista } = documento;
    return vista;
  }

  private verificar(huella: string) {
    const d = this.estado.documentos.find(
      (x) => x.huella?.toLowerCase() === huella.toLowerCase() && x.atestacion,
    );
    if (!d?.atestacion) return { valido: false };
    return {
      valido: !d.atestacion.revocada,
      tipo: d.tipo,
      atestadoEn: d.atestacion.atestadaEn,
      easUid: d.atestacion.easUid,
      revocado: d.atestacion.revocada,
    };
  }

  private async documentoTerminado(
    e: ExpedienteSimulado,
    rol: RolParte,
    tipo: TipoDocumento,
    estado: "ATESTADO" | "REVISION_HUMANA" | "RECHAZADO",
    cuando: Date,
  ): Promise<DocumentoSimulado | undefined> {
    const parte = e.partes.find((p) => p.rol === rol);
    if (!parte) return undefined;
    // Del inmueble y no del id aleatorio del expediente: los documentos sembrados tienen la misma huella en
    // cualquier navegador, y su QR de verificación pública también funciona desde otro dispositivo.
    const sha = await sha256(`${e.externalPropertyId}${tipo}${rol}`);
    const documento: DocumentoSimulado = {
      id: crypto.randomUUID(),
      expedienteId: e.id,
      parteId: parte.id,
      tipo,
      estado,
      sha256: sha,
      huella: await sha256(`sal-${sha}`),
      creadoEn: cuando.toISOString(),
      nombreArchivo:
        estado === "REVISION_HUMANA"
          ? "rol-dudoso.pdf"
          : estado === "RECHAZADO"
            ? "cedula-alterada.pdf"
            : "documento.pdf",
      ...(estado === "RECHAZADO"
        ? { motivoRechazo: "El motor IA detectó indicios de manipulación del documento" }
        : {}),
      ...(estado === "ATESTADO"
        ? {
            atestacion: {
              easUid: hex(32),
              txHash: hex(32),
              atestadaEn: cuando.toISOString(),
              revocada: false,
            },
          }
        : {}),
    };
    this.estado.documentos.push(documento);
    this.estado.validaciones.push(this.validacion(documento, estado === "ATESTADO" ? "APROBADO" : estado));
    return documento;
  }

  // --- Contratos y pagos ------------------------------------------------------------------------------------

  private nuevoContrato(expedienteId: string, datos: GenerarContrato): ContratoSimulado {
    const contrato: ContratoSimulado = {
      id: crypto.randomUUID(),
      expedienteId,
      estado: "VALIDADO",
      canonMensual: datos.canonMensual,
      deposito: datos.deposito,
      inicio: datos.inicio,
      fin: datos.fin,
      diaDePago: datos.diaDePago,
      politicaVersion: 1,
      calendario: calendario(datos.inicio, datos.fin, datos.diaDePago),
      onChain: {
        leaseAddress: LEASE_MANAGER,
        tokenId: String(this.estado.contratos.length + 1),
        periodosPagados: 0,
        deuda: aDinero(0n),
        txHash: hex(32),
      },
      firmas: [],
      solicitudesPendientes: [],
    };
    this.estado.contratos.push(contrato);
    return contrato;
  }

  private async generarContrato(usuario: UsuarioSimulado, expedienteId: string, datos: GenerarContrato) {
    const e = this.expedienteLegible(usuario, expedienteId);
    const esArrendador = e.partes.some((p) => p.externalUserId === usuario.id && p.rol === "ARRENDADOR");
    if (usuario.rol !== "ADMIN" && !esArrendador)
      throw new Problema(403, "Prohibido", "Solo el arrendador o un administrador generan el contrato");
    if (e.estado !== "APROBADO")
      throw new Problema(409, "Conflicto", `El expediente está ${e.estado}; debe estar APROBADO`);
    if (datos.fin <= datos.inicio)
      throw new Problema(422, "Contrato inválido", "La fecha de fin debe ser posterior al inicio");
    const contrato = this.nuevoContrato(expedienteId, datos);
    contrato.estado = "BORRADOR";
    const onChain = contrato.onChain;
    contrato.onChain = null;
    e.estado = "CONTRATADO";
    await this.registrar(usuario, "contrato.generado", `contrato:${contrato.id}`);
    this.programar(2, "contrato.validar", { contratoId: contrato.id, onChain: onChain ?? null });
    return this.vistaContrato(contrato);
  }

  private contrato(id: string): ContratoSimulado {
    const c = this.estado.contratos.find((x) => x.id === id);
    if (!c) throw new Problema(404, "No encontrado", "El contrato no existe");
    return c;
  }

  private vistaContrato(c: ContratoSimulado): Contrato {
    const pendientes = [
      ...this.estado.pagos
        .filter((p) => p.contratoId === c.id && p.estado === "PENDIENTE_APROBACION")
        .map((p) => ({
          id: p.id,
          tipo: "PAGO" as const,
          solicitadaEn: new Date().toISOString(),
          periodo: p.periodo,
          monto: p.monto,
          ...(p.fechaPago ? { fechaPago: p.fechaPago } : {}),
        })),
      ...this.estado.pendientes
        .filter((s) => s.contratoId === c.id)
        .map((s) => ({
          id: s.id,
          tipo: s.tipo,
          solicitadaEn: new Date().toISOString(),
          ...(s.datos as object),
        })),
    ];
    return { ...c, solicitudesPendientes: pendientes };
  }

  private rolEn(usuario: UsuarioSimulado, c: ContratoSimulado): RolParte | undefined {
    return this.estado.expedientes
      .find((e) => e.id === c.expedienteId)
      ?.partes.find((p) => p.externalUserId === usuario.id)?.rol;
  }

  private async firmar(usuario: UsuarioSimulado, contratoId: string) {
    const c = this.contrato(contratoId);
    const rol = this.rolEn(usuario, c);
    if (rol !== "ARRENDADOR" && rol !== "ARRENDATARIO")
      throw new Problema(403, "Prohibido", "Solo firman el arrendador y el arrendatario");
    if (c.estado !== "VALIDADO") throw new Problema(409, "Conflicto", "El contrato debe estar VALIDADO");
    if (c.firmas?.some((f) => f.rol === rol)) throw new Problema(409, "Conflicto", "Ya firmó");
    await this.registrar(usuario, "firma.solicitada", `contrato:${c.id}`);
    this.programar(1.5, "contrato.firmar", { contratoId: c.id, rol });
    return this.vistaContrato(c);
  }

  private async activar(usuario: UsuarioSimulado, contratoId: string) {
    if (usuario.rol !== "ADMIN")
      throw new Problema(403, "Prohibido", "Solo un administrador activa el contrato");
    const c = this.contrato(contratoId);
    if (c.estado !== "FIRMADO") throw new Problema(409, "Conflicto", "El contrato debe estar FIRMADO");
    await this.registrar(usuario, "activacion.aprobada", `contrato:${c.id}`);
    this.programar(1.5, "contrato.activar", { contratoId: c.id });
    return this.vistaContrato(c);
  }

  private async pagar(usuario: UsuarioSimulado, contratoId: string, datos: Record<string, unknown>) {
    const c = this.contrato(contratoId);
    const rol = this.rolEn(usuario, c);
    if (usuario.rol !== "ADMIN" && rol !== "ARRENDATARIO")
      throw new Problema(403, "Prohibido", "Pagan el arrendatario o un administrador");
    if (c.estado !== "ACTIVO" && c.estado !== "EN_MORA")
      throw new Problema(409, "Conflicto", "El contrato no está vigente");
    const periodo = String(datos.periodo);
    const ocupados = new Set(
      this.estado.pagos
        .filter((p) => p.contratoId === c.id && p.estado !== "RECHAZADO")
        .map((p) => p.periodo),
    );
    const siguiente = c.calendario?.find((v) => !ocupados.has(v.periodo));
    if (siguiente?.periodo !== periodo)
      throw new Problema(
        409,
        "Conflicto",
        `Los períodos se registran en orden: el siguiente es ${siguiente?.periodo ?? "ninguno"}`,
      );
    const pago: PagoSimulado = {
      id: crypto.randomUUID(),
      contratoId: c.id,
      periodo,
      vence: siguiente.vence,
      fechaPago: String(datos.fechaPago),
      monto: c.canonMensual,
      estado: usuario.rol === "ADMIN" ? "PENDIENTE_ONCHAIN" : "PENDIENTE_APROBACION",
      txHash: null,
    };
    this.estado.pagos.push(pago);
    await this.registrar(usuario, "pago.solicitado", `contrato:${c.id}`);
    if (pago.estado === "PENDIENTE_ONCHAIN") this.registrarOnChain(c, pago);
    const { contratoId: _, ...vista } = pago;
    return vista;
  }

  private registrarOnChain(_c: ContratoSimulado, pago: PagoSimulado) {
    this.programar(1.5, "pago.registrar", { pagoId: pago.id });
  }

  private async pagoOnChain(c: ContratoSimulado, pago: PagoSimulado) {
    {
      const tarde =
        pago.vence && pago.fechaPago
          ? (Date.parse(pago.fechaPago) - Date.parse(pago.vence)) / 86_400_000 > DIAS_GRACIA
          : false;
      const multa = tarde ? (aCentavos(c.canonMensual) * MULTA_BPS) / 10_000n : 0n;
      pago.estado = "REGISTRADO";
      pago.txHash = hex(32);
      pago.multa = aDinero(multa);
      const deuda = aCentavos(c.onChain?.deuda ?? aDinero(0n)) + multa;
      c.onChain = {
        ...c.onChain,
        periodosPagados: (c.onChain?.periodosPagados ?? 0) + 1,
        deuda: aDinero(deuda),
      };
      if (c.estado === "EN_MORA") c.estado = "ACTIVO";
      await this.registrar(null, "pago.registrado", `contrato:${c.id}`);
    }
  }

  private async pagarMulta(usuario: UsuarioSimulado, contratoId: string, datos: Record<string, unknown>) {
    const c = this.contrato(contratoId);
    const monto = datos.monto as Dinero;
    if (aCentavos(monto) > aCentavos(c.onChain?.deuda ?? aDinero(0n)))
      throw new Problema(422, "Monto inválido", "Supera la deuda vigente");
    if (usuario.rol === "ADMIN") this.aplicarMulta(c, monto);
    else
      this.estado.pendientes.push({
        id: crypto.randomUUID(),
        contratoId: c.id,
        tipo: "PAGO_MULTA",
        datos: { monto, fechaPago: datos.fechaPago },
      });
    await this.registrar(usuario, "pago_multa.solicitado", `contrato:${c.id}`);
    return this.vistaContrato(c);
  }

  private aplicarMulta(c: ContratoSimulado, monto: Dinero) {
    this.programar(1.5, "multa.aplicar", { contratoId: c.id, monto });
  }

  private async terminar(usuario: UsuarioSimulado, contratoId: string, datos: Record<string, unknown>) {
    const c = this.contrato(contratoId);
    if (usuario.rol === "ADMIN") this.aplicarTerminacion(c);
    else
      this.estado.pendientes.push({
        id: crypto.randomUUID(),
        contratoId: c.id,
        tipo: "TERMINACION",
        datos: { motivo: datos.motivo },
      });
    await this.registrar(usuario, "terminacion.solicitada", `contrato:${c.id}`);
    return this.vistaContrato(c);
  }

  private aplicarTerminacion(c: ContratoSimulado) {
    this.programar(1.5, "contrato.terminar", { contratoId: c.id });
  }

  private async decidirSolicitud(
    usuario: UsuarioSimulado,
    solicitudId: string,
    datos: Record<string, unknown>,
  ) {
    if (usuario.rol !== "ADMIN")
      throw new Problema(403, "Prohibido", "Solo un administrador decide solicitudes");
    const aprobada = datos.decision === "APROBADO";
    const pago = this.estado.pagos.find((p) => p.id === solicitudId && p.estado === "PENDIENTE_APROBACION");
    if (pago) {
      const c = this.contrato(pago.contratoId);
      if (aprobada) {
        pago.estado = "PENDIENTE_ONCHAIN";
        this.registrarOnChain(c, pago);
      } else {
        pago.estado = "RECHAZADO";
        pago.motivoRechazo = String(datos.motivo ?? "");
      }
      await this.registrar(usuario, `solicitud.${aprobada ? "aprobada" : "rechazada"}`, `contrato:${c.id}`);
      return this.vistaContrato(c);
    }
    const i = this.estado.pendientes.findIndex((s) => s.id === solicitudId);
    const solicitud = this.estado.pendientes[i];
    if (!solicitud) throw new Problema(404, "No encontrado", "La solicitud no existe");
    this.estado.pendientes.splice(i, 1);
    const c = this.contrato(solicitud.contratoId);
    if (aprobada && solicitud.tipo === "TERMINACION") this.aplicarTerminacion(c);
    if (aprobada && solicitud.tipo === "PAGO_MULTA")
      this.aplicarMulta(c, (solicitud.datos as { monto: Dinero }).monto);
    await this.registrar(usuario, `solicitud.${aprobada ? "aprobada" : "rechazada"}`, `contrato:${c.id}`);
    return this.vistaContrato(c);
  }

  // --- Bitácora -------------------------------------------------------------------------------------------

  private async registrar(
    usuario: UsuarioSimulado | null,
    accion: string,
    entidad: string,
    cuando = new Date(),
  ) {
    const anterior = this.estado.bitacora.at(-1);
    const evento = {
      id: crypto.randomUUID(),
      secuencia: (anterior?.secuencia ?? 0) + 1,
      actor: usuario ? `usuario:${usuario.id}` : "servicio:oraculo",
      accion,
      entidad,
      ocurridoEn: cuando.toISOString(),
      prevHash: anterior?.hash ?? null,
      hash: "",
    };
    evento.hash = await sha256(JSON.stringify({ ...evento, hash: undefined }));
    this.estado.bitacora.push(evento);
  }

  private auditoria(usuario: UsuarioSimulado, url: URL) {
    const entidad = url.searchParams.get("entidad");
    const completa = usuario.rol === "ADMIN" || usuario.rol === "AUDITOR";
    const items = this.estado.bitacora
      .filter((e) => completa || e.actor === `usuario:${usuario.id}`)
      .filter(
        (e) =>
          !entidad || (entidad.includes(":") ? e.entidad === entidad : e.entidad.startsWith(`${entidad}:`)),
      )
      .map(({ secuencia: _, ...e }) => e);
    return { items, nextCursor: null };
  }

  // --- Utilidades -----------------------------------------------------------------------------------------

  /**
   * Programa un paso asíncrono de la IA o del oráculo. Las tareas se guardan con el estado, así que una recarga de
   * la página las retoma en lugar de dejar el documento o el contrato a medias.
   */
  private programar(pasos: number, accion: Tarea["accion"], datos: Record<string, unknown>) {
    const tarea: Tarea = { id: crypto.randomUUID(), accion, datos, en: Date.now() + pasos * this.retardoMs };
    this.estado.tareas.push(tarea);
    this.agendar(tarea);
  }

  private agendar(tarea: Tarea) {
    setTimeout(() => void this.ejecutar(tarea.id), Math.max(0, tarea.en - Date.now()));
  }

  private async ejecutar(id: string) {
    const i = this.estado.tareas.findIndex((t) => t.id === id);
    const tarea = this.estado.tareas[i];
    if (!tarea) return;
    this.estado.tareas.splice(i, 1);
    const datos = tarea.datos as Record<string, string> & { monto?: Dinero; onChain?: Contrato["onChain"] };
    const documento = this.estado.documentos.find((d) => d.id === datos.documentoId);
    const contrato = this.estado.contratos.find((c) => c.id === datos.contratoId);
    switch (tarea.accion) {
      case "documento.procesar":
        if (documento?.estado === "RECIBIDO") documento.estado = "PROCESANDO";
        break;
      case "documento.validar":
        if (documento) await this.validarConIa(documento);
        break;
      case "documento.atestar":
        if (documento) await this.atestar(documento);
        break;
      case "documento.revocar":
        if (documento) {
          documento.estado = "REVOCADO";
          if (documento.atestacion) documento.atestacion = { ...documento.atestacion, revocada: true };
          await this.registrar(null, "documento.revocado", `documento:${documento.id}`);
          this.recalcular(documento.expedienteId);
        }
        break;
      case "contrato.validar":
        if (contrato) {
          contrato.estado = "VALIDADO";
          contrato.onChain = datos.onChain ?? null;
          await this.registrar(null, "contrato.validado", `contrato:${contrato.id}`);
        }
        break;
      case "contrato.firmar":
        if (contrato) {
          const rol = datos.rol as RolParte;
          contrato.firmas = [
            ...(contrato.firmas ?? []),
            { rol, firmadoEn: new Date().toISOString(), txHash: hex(32) },
          ];
          if (contrato.firmas.length >= 2) contrato.estado = "FIRMADO";
          await this.registrar(null, "contrato.firmado", `contrato:${contrato.id}`);
        }
        break;
      case "contrato.activar":
        if (contrato) {
          contrato.estado = "ACTIVO";
          await this.registrar(null, "contrato.activo", `contrato:${contrato.id}`);
        }
        break;
      case "pago.registrar": {
        const pago = this.estado.pagos.find((p) => p.id === datos.pagoId);
        const delPago = this.estado.contratos.find((c) => c.id === pago?.contratoId);
        if (pago && delPago) await this.pagoOnChain(delPago, pago);
        break;
      }
      case "multa.aplicar":
        if (contrato && datos.monto) {
          const deuda = aCentavos(contrato.onChain?.deuda ?? aDinero(0n)) - aCentavos(datos.monto);
          contrato.onChain = { ...contrato.onChain, deuda: aDinero(deuda < 0n ? 0n : deuda) };
          await this.registrar(null, "pago.registrado", `contrato:${contrato.id}`);
        }
        break;
      case "contrato.terminar":
        if (contrato) {
          // Como el LeaseManager (ADR 0026): el depósito cubre el canon vencido e impago y las multas, y
          // `deuda` queda con el saldo que no alcanzó a cubrir.
          const impagos = (contrato.calendario ?? [])
            .slice(contrato.onChain?.periodosPagados ?? 0)
            .filter((v) => Date.parse(v.vence) <= Date.now()).length;
          const adeudado =
            aCentavos(contrato.onChain?.deuda ?? aDinero(0n)) +
            aCentavos(contrato.canonMensual) * BigInt(impagos);
          const saldo = adeudado - aCentavos(contrato.deposito);
          contrato.onChain = { ...contrato.onChain, deuda: aDinero(saldo > 0n ? saldo : 0n) };
          contrato.estado = "TERMINADO";
          const e = this.estado.expedientes.find((x) => x.id === contrato.expedienteId);
          if (e) e.estado = "CERRADO";
          await this.registrar(null, "contrato.terminado", `contrato:${contrato.id}`);
        }
        break;
    }
    this.guardar();
  }

  private cargar(): EstadoSimulador | null {
    if (!this.persistir) return null;
    try {
      for (const clave of CLAVES_ANTERIORES) localStorage.removeItem(clave);
      const guardado = localStorage.getItem(CLAVE_ALMACEN);
      return guardado ? (JSON.parse(guardado) as EstadoSimulador) : null;
    } catch {
      return null;
    }
  }

  private guardar() {
    if (!this.persistir) return;
    try {
      localStorage.setItem(CLAVE_ALMACEN, JSON.stringify(this.estado));
    } catch {
      // Sin almacenamiento (ventana privada): el simulador sigue en memoria.
    }
  }
}
