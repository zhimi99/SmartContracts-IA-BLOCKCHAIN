import { createHmac, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  DocumentoVista,
  ExpedienteVista,
  ParteVista,
  ValidacionVista,
} from "../../src/application/vistas.js";
import type { Hex, TipoDocumento } from "../../src/domain/modelos.js";
import { hashEvento } from "../../src/infrastructure/persistencia/repositorios.js";
import { EntornoApi, PLATAFORMA, pdf, SOLO_LECTURA } from "../apoyo/entorno-api.js";
import { hasta } from "../apoyo/esperar.js";
import { huella, MARCA } from "../apoyo/idp-simulado.js";
import type { Usuario } from "../apoyo/supabase-simulado.js";

let e: EntornoApi;
let plataforma: string;
let secretoWebhook: string;

async function tokenDeServicio(credenciales: { clienteId: string; secreto: string }, scope?: string) {
  const r = await e.llamar<{ access_token: string; scope: string }>({
    metodo: "POST",
    ruta: "/v1/oauth/token",
    clave: null,
    cabeceras: { "content-type": "application/x-www-form-urlencoded" },
    cuerpo: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: credenciales.clienteId,
      client_secret: credenciales.secreto,
      ...(scope ? { scope } : {}),
    }).toString(),
    operacion: "emitirTokenServicio",
  });
  expect(r.codigo).toBe(200);
  return r.cuerpo.access_token;
}

beforeAll(async () => {
  e = await EntornoApi.iniciar();
  plataforma = await tokenDeServicio(PLATAFORMA);
  const r = await e.llamar<{ id: string; secret: string }>({
    metodo: "POST",
    ruta: "/v1/webhooks",
    token: plataforma,
    cuerpo: {
      url: e.receptor.url,
      eventos: [
        "documento.validado",
        "documento.requiere_revision",
        "documento.rechazado",
        "documento.revocado",
        "expediente.aprobado",
      ],
    },
    operacion: "suscribirWebhook",
  });
  expect(r.codigo).toBe(201);
  expect(r.cuerpo.secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
  secretoWebhook = r.cuerpo.secret;
});

afterAll(async () => {
  await e?.cerrar();
});

async function crearExpediente(usuario: Usuario): Promise<ExpedienteVista> {
  const r = await e.llamar<ExpedienteVista>({
    metodo: "POST",
    ruta: "/v1/expedientes",
    token: usuario.token,
    cuerpo: { externalPropertyId: `inmueble-${randomUUID()}` },
    operacion: "crearExpediente",
  });
  expect(r.codigo).toBe(201);
  return r.cuerpo;
}

async function agregarParte(
  expedienteId: string,
  token: string,
  cuerpo: Record<string, string>,
): Promise<ParteVista> {
  const r = await e.llamar<ParteVista>({
    metodo: "POST",
    ruta: `/v1/expedientes/${expedienteId}/partes`,
    token,
    cuerpo,
    operacion: "agregarParte",
  });
  expect(r.codigo).toBe(201);
  return r.cuerpo;
}

async function subir(expedienteId: string, token: string, tipo: TipoDocumento, archivo: Uint8Array) {
  return e.llamar<DocumentoVista>({
    metodo: "POST",
    ruta: `/v1/expedientes/${expedienteId}/documentos`,
    token,
    formulario: { campos: { tipo }, archivo },
    operacion: "subirDocumento",
  });
}

async function expediente(id: string, token: string): Promise<ExpedienteVista> {
  const r = await e.llamar<ExpedienteVista>({
    metodo: "GET",
    ruta: `/v1/expedientes/${id}`,
    token,
    operacion: "obtenerExpediente",
  });
  expect(r.codigo).toBe(200);
  return r.cuerpo;
}

/** Espera a que el documento llegue a `estado` (o a cualquier estado final si no se indica). */
async function documentoEn(expedienteId: string, documentoId: string, token: string, estado: string) {
  return hasta(
    async () => {
      const exp = await expediente(expedienteId, token);
      return exp.documentos.find((d) => d.id === documentoId && d.estado === estado);
    },
    { descripcion: `documento ${documentoId} en ${estado}` },
  );
}

function verificarFirmaWebhook(cabeceras: Record<string, unknown>, cuerpo: string): void {
  const firma = String(cabeceras["x-gobernanza-signature"]);
  const [, marca, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(firma) ?? [];
  expect(marca, firma).toBeDefined();
  expect(Math.abs(Date.now() / 1000 - Number(marca))).toBeLessThan(60);
  expect(v1).toBe(createHmac("sha256", secretoWebhook).update(`${marca}.${cuerpo}`).digest("hex"));
}

describe("salud y autenticación", () => {
  it("responde la salud sin autenticación", async () => {
    const r = await e.llamar({ metodo: "GET", ruta: "/salud", operacion: "obtenerSalud" });
    expect(r.codigo).toBe(200);
    expect(r.cuerpo).toEqual({ estado: "ok" });
  });

  it("emite tokens de cuenta de servicio con Basic o en el cuerpo, y nunca se guardan en caché", async () => {
    const basica = Buffer.from(`${PLATAFORMA.clienteId}:${PLATAFORMA.secreto}`).toString("base64");
    const r = await e.llamar<{ token_type: string; expires_in: number; scope: string }>({
      metodo: "POST",
      ruta: "/v1/oauth/token",
      clave: null,
      cabeceras: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${basica}` },
      cuerpo: "grant_type=client_credentials&scope=webhooks:write",
      operacion: "emitirTokenServicio",
    });
    expect(r.codigo).toBe(200);
    expect(r.cabeceras["cache-control"]).toBe("no-store");
    expect(r.cuerpo).toMatchObject({ token_type: "Bearer", expires_in: 900, scope: "webhooks:write" });
  });

  it.each([
    [{ grant_type: "password" }, 400, "unsupported_grant_type"],
    [{ grant_type: "client_credentials" }, 401, "invalid_client"],
    [
      { grant_type: "client_credentials", client_id: PLATAFORMA.clienteId, client_secret: "otro" },
      401,
      "invalid_client",
    ],
    [
      {
        grant_type: "client_credentials",
        client_id: SOLO_LECTURA.clienteId,
        client_secret: SOLO_LECTURA.secreto,
        scope: "webhooks:write",
      },
      400,
      "invalid_scope",
    ],
  ])("responde los errores de OAuth (%j)", async (cuerpo, codigo, error) => {
    const r = await e.llamar<{ error: string }>({
      metodo: "POST",
      ruta: "/v1/oauth/token",
      clave: null,
      cabeceras: { "content-type": "application/x-www-form-urlencoded" },
      cuerpo: new URLSearchParams(cuerpo).toString(),
      operacion: "emitirTokenServicio",
    });
    expect(r.codigo).toBe(codigo);
    expect(r.cuerpo.error).toBe(error);
  });

  it("exige un token válido de Supabase o de cuenta de servicio", async () => {
    const ajeno = await e.supabase.usuario("ADMIN", { emisor: "https://otro.supabase.co/auth/v1" });
    for (const token of [undefined, "no-es-un-jwt", ajeno.token, `${plataforma.slice(0, -4)}AAAA`]) {
      const r = await e.llamar<{ type: string; status: number }>({
        metodo: "GET",
        ruta: `/v1/expedientes/${randomUUID()}`,
        ...(token ? { token } : {}),
        operacion: "obtenerExpediente",
      });
      expect(r.codigo).toBe(401);
      expect(r.cabeceras["content-type"]).toContain("application/problem+json");
      expect(r.cuerpo.type).toBe("https://gobernanza.smartuz.net/problemas/no-autenticado");
    }
  });
});

describe("suscripción a webhooks", () => {
  it("la permite solo a cuentas con webhooks:write, con https y eventos válidos", async () => {
    const soloLectura = await tokenDeServicio(SOLO_LECTURA);
    const usuario = await e.supabase.usuario("ADMIN");
    const casos: Array<[string, unknown, number]> = [
      [soloLectura, { url: "https://plataforma.example/webhooks", eventos: ["documento.validado"] }, 403],
      [usuario.token, { url: "https://plataforma.example/webhooks", eventos: ["documento.validado"] }, 403],
      [plataforma, { url: "ftp://plataforma.example/webhooks", eventos: ["documento.validado"] }, 400],
      [plataforma, { url: "https://plataforma.example/webhooks", eventos: [] }, 400],
      [plataforma, { url: "https://plataforma.example/webhooks", eventos: ["pago.inventado"] }, 400],
    ];
    for (const [token, cuerpo, codigo] of casos) {
      const r = await e.llamar({
        metodo: "POST",
        ruta: "/v1/webhooks",
        token,
        cuerpo,
        operacion: "suscribirWebhook",
      });
      expect(r.codigo, JSON.stringify(cuerpo)).toBe(codigo);
    }
  });
});

describe("expediente de arriendo de punta a punta", () => {
  let arrendador: Usuario;
  let arrendatario: Usuario;
  let admin: Usuario;
  let exp: ExpedienteVista;
  const documentos: Record<string, DocumentoVista> = {};

  beforeAll(async () => {
    arrendador = await e.supabase.usuario("ARRENDADOR");
    arrendatario = await e.supabase.usuario("ARRENDATARIO");
    admin = await e.administrador();
  });

  it("crea el expediente con Idempotency-Key y el arrendador queda como parte", async () => {
    const clave = randomUUID();
    const cuerpo = { externalPropertyId: "inmueble-quito-001" };
    const pedir = (c: unknown, k: string | null = clave) =>
      e.llamar<ExpedienteVista>({
        metodo: "POST",
        ruta: "/v1/expedientes",
        token: arrendador.token,
        cuerpo: c,
        clave: k,
        operacion: "crearExpediente",
      });

    const primera = await pedir(cuerpo);
    expect(primera.codigo).toBe(201);
    exp = primera.cuerpo;
    expect(exp).toMatchObject({ estado: "ABIERTO", policyVersion: 1, contratoId: null, documentos: [] });
    expect(exp.partes).toEqual([
      {
        id: expect.any(String),
        externalUserId: arrendador.id,
        rol: "ARRENDADOR",
        direccion: e.custodia.direccion(arrendador.id),
      },
    ]);

    const repetida = await pedir(cuerpo);
    expect(repetida.codigo).toBe(201);
    expect(repetida.cabeceras["idempotent-replayed"]).toBe("true");
    expect(repetida.cuerpo).toEqual(exp);

    expect((await pedir({ externalPropertyId: "otro" })).codigo).toBe(422);
    expect((await pedir(cuerpo, null)).codigo).toBe(400);
    expect((await pedir({ externalPropertyId: "" }, randomUUID())).codigo).toBe(400);
  });

  it("aplica la matriz de permisos al crear y leer", async () => {
    const r = await e.llamar({
      metodo: "POST",
      ruta: "/v1/expedientes",
      token: arrendatario.token,
      cuerpo: { externalPropertyId: "inmueble-x" },
      operacion: "crearExpediente",
    });
    expect(r.codigo).toBe(403);

    const extrano = await e.supabase.usuario("ARRENDADOR");
    const auditor = await e.supabase.usuario("AUDITOR");
    const ruta = `/v1/expedientes/${exp.id}`;
    expect(
      (await e.llamar({ metodo: "GET", ruta, token: extrano.token, operacion: "obtenerExpediente" })).codigo,
    ).toBe(403);
    expect(
      (await e.llamar({ metodo: "GET", ruta, token: auditor.token, operacion: "obtenerExpediente" })).codigo,
    ).toBe(200);
    expect(
      (
        await e.llamar({
          metodo: "GET",
          ruta: `/v1/expedientes/${randomUUID()}`,
          token: admin.token,
          operacion: "obtenerExpediente",
        })
      ).codigo,
    ).toBe(404);
    expect(
      (await e.llamar({ metodo: "GET", ruta: "/v1/expedientes/no-es-uuid", token: admin.token })).codigo,
    ).toBe(400);
  });

  it("agrega al arrendatario con sus datos declarados y su cuenta custodiada", async () => {
    const parte = await agregarParte(exp.id, arrendador.token, {
      externalUserId: arrendatario.id,
      rol: "ARRENDATARIO",
      nombreDeclarado: "Persona de Prueba",
      identificacionDeclarada: "0000000000",
    });
    expect(parte).toMatchObject({ rol: "ARRENDATARIO", direccion: e.custodia.direccion(arrendatario.id) });

    const otro = await e.llamar({
      metodo: "POST",
      ruta: `/v1/expedientes/${exp.id}/partes`,
      token: arrendador.token,
      cuerpo: { externalUserId: randomUUID(), rol: "ARRENDATARIO" },
      operacion: "agregarParte",
    });
    expect(otro.codigo).toBe(409);

    const porArrendatario = await e.llamar({
      metodo: "POST",
      ruta: `/v1/expedientes/${exp.id}/partes`,
      token: arrendatario.token,
      cuerpo: { externalUserId: randomUUID(), rol: "GARANTE" },
      operacion: "agregarParte",
    });
    expect(porArrendatario.codigo).toBe(403);
  });

  it("valida, atesta y notifica la cédula del arrendador con la huella con sal (ADR 0018)", async () => {
    const archivo = pdf();
    const r = await subir(exp.id, arrendador.token, "CEDULA", archivo);
    expect(r.codigo).toBe(202);
    const parteArrendador = exp.partes.find((p) => p.rol === "ARRENDADOR");
    expect(r.cuerpo).toMatchObject({ tipo: "CEDULA", estado: "RECIBIDO", parteId: parteArrendador?.id });
    const documentoId = r.cuerpo.id;

    const entrega = await e.receptor.esperar("documento.validado", documentoId);
    verificarFirmaWebhook(entrega.cabeceras, entrega.cuerpo);
    expect(entrega.cabeceras["x-gobernanza-event"]).toBe("documento.validado");
    expect(entrega.evento).toEqual({
      id: expect.any(String),
      type: "documento.validado",
      occurredAt: expect.any(String),
      data: { expedienteId: exp.id, externalPropertyId: exp.externalPropertyId, documentoId },
    });

    const atestado = await documentoEn(exp.id, documentoId, arrendador.token, "ATESTADO");
    expect(atestado.atestacion).toMatchObject({ revocada: false, easUid: expect.stringMatching(/^0x/) });
    documentos.cedulaArrendador = atestado;

    // El IDP recibió la sal; la huella atestada es SHA-256(sal ‖ SHA-256(archivo)), no el hash del archivo.
    const peticion = e.idp.peticiones.find((p) => p.sha256 === atestado.sha256);
    expect(peticion).toMatchObject({ tipo: "CEDULA", mime: "application/pdf" });
    expect(huella(peticion?.sal as Hex, archivo)).toBe(atestado.huella);
    expect(atestado.huella).not.toBe(atestado.sha256);

    const atestar = e.oraculo.recibidos.find((t) => t.datos.documentoId === documentoId);
    expect(atestar?.nombre).toBe("atestar-documento");
    expect(atestar?.datos).toMatchObject({
      receptor: e.custodia.direccion(arrendador.id),
      resultado: { docHash: atestado.huella, tipo: 1, decision: 1 },
    });
  });

  it("verifica públicamente la huella atestada sin revelar documentos no atestados", async () => {
    const { huella: h, atestacion } = documentos.cedulaArrendador as DocumentoVista;
    const r = await e.llamar({ metodo: "GET", ruta: `/v1/verificar/${h}`, operacion: "verificarDocumento" });
    expect(r.codigo).toBe(200);
    expect(r.cuerpo).toMatchObject({
      valido: true,
      tipo: "CEDULA",
      revocado: false,
      easUid: atestacion?.easUid,
    });

    const ajena = await e.llamar({
      metodo: "GET",
      ruta: `/v1/verificar/0x${"ab".repeat(32)}`,
      operacion: "verificarDocumento",
    });
    expect(ajena.cuerpo).toEqual({ valido: false });
    expect((await e.llamar({ metodo: "GET", ruta: "/v1/verificar/0x1234" })).codigo).toBe(400);
  });

  it("rechaza subidas inválidas antes de validar", async () => {
    const extrano = await e.supabase.usuario("ARRENDATARIO");
    expect((await subir(exp.id, arrendador.token, "CEDULA", pdf())).codigo).toBe(409);
    expect((await subir(exp.id, extrano.token, "CEDULA", pdf())).codigo).toBe(403);
    expect((await subir(exp.id, arrendador.token, "ROL_DE_PAGOS", Buffer.from("texto plano"))).codigo).toBe(
      415,
    );
    expect((await subir(randomUUID(), arrendador.token, "CEDULA", pdf())).codigo).toBe(404);

    const sinArchivo = await e.llamar({
      metodo: "POST",
      ruta: `/v1/expedientes/${exp.id}/documentos`,
      token: arrendador.token,
      formulario: { campos: { tipo: "CEDULA" } },
      operacion: "subirDocumento",
    });
    expect(sinArchivo.codigo).toBe(400);
    const tipoInvalido = await e.llamar({
      metodo: "POST",
      ruta: `/v1/expedientes/${exp.id}/documentos`,
      token: arrendador.token,
      formulario: { campos: { tipo: "PASAPORTE" }, archivo: pdf() },
      operacion: "subirDocumento",
    });
    expect(tipoInvalido.codigo).toBe(400);
    const json = await e.llamar({
      metodo: "POST",
      ruta: `/v1/expedientes/${exp.id}/documentos`,
      token: arrendador.token,
      cuerpo: { tipo: "CEDULA" },
      operacion: "subirDocumento",
    });
    expect(json.codigo).toBe(415);
  });

  it("lleva un caso dudoso a revisión humana y lo atesta con la decisión firmada del administrador", async () => {
    const r = await subir(exp.id, arrendador.token, "CERTIFICADO_PROPIEDAD", pdf(MARCA.revision));
    const documentoId = r.cuerpo.id;
    await e.receptor.esperar("documento.requiere_revision", documentoId);
    await documentoEn(exp.id, documentoId, arrendador.token, "REVISION_HUMANA");

    const ruta = `/v1/documentos/${documentoId}/validacion`;
    const propia = await e.llamar<ValidacionVista>({
      metodo: "GET",
      ruta,
      token: arrendador.token,
      operacion: "obtenerValidacion",
    });
    expect(propia.codigo).toBe(200);
    expect(propia.cuerpo).toMatchObject({
      documentoId,
      decision: "REVISION_HUMANA",
      score: 0.7,
      modelVersion: "idp-simulado-v1",
      camposExtraidos: { nombre: "Persona de Prueba", identificacion: null },
      revisionHumana: null,
    });
    expect(propia.cuerpo.hallazgos).toHaveLength(1);
    expect(
      (await e.llamar({ metodo: "GET", ruta, token: arrendatario.token, operacion: "obtenerValidacion" }))
        .codigo,
    ).toBe(403);

    const decidir = (token: string, decision = "APROBADO") =>
      e.llamar<ValidacionVista>({
        metodo: "POST",
        ruta: `/v1/validaciones/${propia.cuerpo.id}/decision`,
        token,
        cuerpo: { decision, motivo: "Escritura verificada en el registro de la propiedad" },
        operacion: "decidirRevision",
      });
    expect((await decidir(arrendador.token)).codigo).toBe(403);
    const decision = await decidir(admin.token);
    expect(decision.codigo).toBe(200);
    expect(decision.cuerpo.revisionHumana).toEqual({
      decision: "APROBADO",
      motivo: "Escritura verificada en el registro de la propiedad",
      adminId: admin.id,
    });
    expect((await decidir(admin.token, "RECHAZADO")).codigo).toBe(409);

    await e.receptor.esperar("documento.validado", documentoId);
    await documentoEn(exp.id, documentoId, arrendador.token, "ATESTADO");
    const atestar = e.oraculo.recibidos.find((t) => t.datos.documentoId === documentoId);
    expect(atestar?.datos).toMatchObject({
      resultado: { decision: 2 },
      decisionAdministrador: { decision: 1, firmante: e.custodia.direccion(admin.id) },
    });
  });

  it("rechaza lo que el motor IA rechaza y admite volver a subirlo", async () => {
    const cedula = await subir(exp.id, arrendatario.token, "CEDULA", pdf());
    const rechazado = await subir(exp.id, arrendatario.token, "ROL_DE_PAGOS", pdf(MARCA.rechazo));
    await e.receptor.esperar("documento.rechazado", rechazado.cuerpo.id);
    const doc = await documentoEn(exp.id, rechazado.cuerpo.id, arrendatario.token, "RECHAZADO");
    expect(doc.motivoRechazo).toBe("Rechazado por el motor IA");
    await documentoEn(exp.id, cedula.cuerpo.id, arrendatario.token, "ATESTADO");
    expect((await expediente(exp.id, arrendatario.token)).estado).toBe("EN_VALIDACION");

    // El IDP compara el documento con los datos declarados de la parte.
    expect(e.idp.peticiones.find((p) => p.sha256 === doc.sha256)).toMatchObject({
      nombreDeclarado: "Persona de Prueba",
      identificacionDeclarada: "0000000000",
    });

    const otraVez = await subir(exp.id, arrendatario.token, "ROL_DE_PAGOS", pdf());
    expect(otraVez.codigo).toBe(202);
    documentos.rolDePagos = await documentoEn(exp.id, otraVez.cuerpo.id, arrendatario.token, "ATESTADO");
    documentos.cedulaArrendatario = await documentoEn(
      exp.id,
      cedula.cuerpo.id,
      arrendatario.token,
      "ATESTADO",
    );
  });

  it("aprueba el expediente cuando todas las partes tienen sus documentos atestados", async () => {
    await e.receptor.esperar("expediente.aprobado", exp.id);
    expect((await expediente(exp.id, arrendador.token)).estado).toBe("APROBADO");
  });

  it("revoca una atestación con la firma del administrador y el expediente vuelve a validación", async () => {
    const documentoId = documentos.cedulaArrendatario?.id as string;
    const revocar = (token: string) =>
      e.llamar<DocumentoVista>({
        metodo: "POST",
        ruta: `/v1/documentos/${documentoId}/revocacion`,
        token,
        cuerpo: { motivo: "Cédula reportada como extraviada" },
        operacion: "revocarAtestacion",
      });
    expect((await revocar(arrendador.token)).codigo).toBe(403);
    const r = await revocar(admin.token);
    expect(r.codigo).toBe(202);
    expect(r.cuerpo.estado).toBe("ATESTADO");
    expect((await revocar(admin.token)).codigo).toBe(409);

    await e.receptor.esperar("documento.revocado", documentoId);
    const revocado = await documentoEn(exp.id, documentoId, arrendatario.token, "REVOCADO");
    expect(revocado.atestacion?.revocada).toBe(true);
    expect((await expediente(exp.id, arrendador.token)).estado).toBe("EN_VALIDACION");

    const v = await e.llamar({
      metodo: "GET",
      ruta: `/v1/verificar/${revocado.huella}`,
      operacion: "verificarDocumento",
    });
    expect(v.cuerpo).toMatchObject({ valido: false, revocado: true });
    expect((await revocar(admin.token)).codigo).toBe(409);
  });
});

describe("rechazos fuera del motor IA", () => {
  let arrendador: Usuario;
  let exp: ExpedienteVista;

  beforeAll(async () => {
    arrendador = await e.supabase.usuario("ARRENDADOR");
    exp = await crearExpediente(arrendador);
  });

  it("rechaza un documento que el IDP no puede procesar", async () => {
    const r = await subir(exp.id, arrendador.token, "CEDULA", pdf(MARCA.noProcesable));
    await e.receptor.esperar("documento.rechazado", r.cuerpo.id);
    const doc = await documentoEn(exp.id, r.cuerpo.id, arrendador.token, "RECHAZADO");
    expect(doc.motivoRechazo).toContain("Documento ilegible");
  });

  it("rechaza un resultado del IDP firmado para otra huella", async () => {
    const r = await subir(exp.id, arrendador.token, "CEDULA", pdf(MARCA.huellaAjena));
    const doc = await documentoEn(exp.id, r.cuerpo.id, arrendador.token, "RECHAZADO");
    expect(doc.motivoRechazo).toMatch(/huella/i);
    expect(e.oraculo.recibidos.some((t) => t.datos.documentoId === r.cuerpo.id)).toBe(false);
  });

  it("registra el rechazo del oráculo y permite volver a subir el documento", async () => {
    e.oraculo.rechazarProximo("TRANSACCION_REVERTIDA");
    const r = await subir(exp.id, arrendador.token, "CERTIFICADO_PROPIEDAD", pdf());
    await e.receptor.esperar("documento.rechazado", r.cuerpo.id);
    const doc = await documentoEn(exp.id, r.cuerpo.id, arrendador.token, "RECHAZADO");
    expect(doc.motivoRechazo).toBe("TRANSACCION_REVERTIDA");
    expect((await subir(exp.id, arrendador.token, "CERTIFICADO_PROPIEDAD", pdf())).codigo).toBe(202);
  });

  it("mantiene la atestación si el oráculo rechaza la revocación", async () => {
    const r = await subir(exp.id, arrendador.token, "PLANILLA_SERVICIOS", pdf());
    await documentoEn(exp.id, r.cuerpo.id, arrendador.token, "ATESTADO");
    // Un administrador de la plataforma que el oráculo no tiene en ORACULO_ADMINISTRADORES.
    const noAutorizado = await e.supabase.usuario("ADMIN");
    const revocar = await e.llamar({
      metodo: "POST",
      ruta: `/v1/documentos/${r.cuerpo.id}/revocacion`,
      token: noAutorizado.token,
      cuerpo: { motivo: "Prueba de revocación no autorizada" },
      operacion: "revocarAtestacion",
    });
    expect(revocar.codigo).toBe(202);
    const fila = await hasta(
      () => e.api.prisma.revocacion.findFirst({ where: { documentoId: r.cuerpo.id, estado: "RECHAZADA" } }),
      { descripcion: "revocación rechazada" },
    );
    expect(fila.rechazoMotivo).toBe("ADMINISTRADOR_NO_AUTORIZADO");
    const exp2 = await expediente(exp.id, arrendador.token);
    expect(exp2.documentos.find((d) => d.id === r.cuerpo.id)?.estado).toBe("ATESTADO");
  });
});

describe("bandeja de expedientes", () => {
  interface Pagina {
    items: Array<{
      id: string;
      estado: string;
      externalPropertyId: string;
      documentos: { total: number; porEstado: Record<string, number> };
      contratoId: string | null;
    }>;
    nextCursor: string | null;
  }
  const listar = (token: string, consulta = "") =>
    e.llamar<Pagina>({
      metodo: "GET",
      ruta: `/v1/expedientes${consulta}`,
      token,
      operacion: "listarExpedientes",
    });

  it("lista lo que cada uno puede leer, del más reciente al más antiguo, con cursor y filtros", async () => {
    const arrendador = await e.supabase.usuario("ARRENDADOR");
    const arrendatario = await e.supabase.usuario("ARRENDATARIO");
    const ajeno = await e.supabase.usuario("ARRENDADOR");
    const auditor = await e.supabase.usuario("AUDITOR");
    const primero = await crearExpediente(arrendador);
    const segundo = await crearExpediente(arrendador);
    const tercero = await crearExpediente(arrendador);
    await agregarParte(segundo.id, arrendador.token, {
      externalUserId: arrendatario.id,
      rol: "ARRENDATARIO",
    });
    expect((await subir(segundo.id, arrendador.token, "CEDULA", pdf("bandeja"))).codigo).toBe(202);
    const delAjeno = await crearExpediente(ajeno);

    const propia = await listar(arrendador.token);
    expect(propia.codigo).toBe(200);
    expect(propia.cuerpo.items.map((i) => i.id)).toEqual([tercero.id, segundo.id, primero.id]);
    expect(propia.cuerpo.nextCursor).toBeNull();
    expect(propia.cuerpo.items[1]?.documentos.total).toBe(1);
    expect(propia.cuerpo.items[0]?.documentos).toEqual({ total: 0, porEstado: {} });

    expect((await listar(arrendatario.token)).cuerpo.items.map((i) => i.id)).toEqual([segundo.id]);

    const pagina1 = await listar(arrendador.token, "?limit=2");
    expect(pagina1.cuerpo.items.map((i) => i.id)).toEqual([tercero.id, segundo.id]);
    const pagina2 = await listar(arrendador.token, `?limit=2&cursor=${pagina1.cuerpo.nextCursor}`);
    expect(pagina2.cuerpo.items.map((i) => i.id)).toEqual([primero.id]);
    expect(pagina2.cuerpo.nextCursor).toBeNull();

    const todos = await listar(auditor.token, "?limit=100");
    expect(todos.cuerpo.items.map((i) => i.id)).toEqual(expect.arrayContaining([primero.id, delAjeno.id]));
    const porInmueble = await listar(auditor.token, `?externalPropertyId=${primero.externalPropertyId}`);
    expect(porInmueble.cuerpo.items.map((i) => i.id)).toEqual([primero.id]);
    const abiertos = await listar(arrendador.token, "?estado=ABIERTO");
    expect(abiertos.cuerpo.items.map((i) => i.id)).toEqual([tercero.id, primero.id]);

    const deLaPlataforma = await listar(plataforma);
    expect(deLaPlataforma.codigo).toBe(200);
    expect(deLaPlataforma.cuerpo.items.map((i) => i.id)).not.toContain(primero.id);

    for (const consulta of [
      "?cursor=abc",
      "?limit=0",
      "?limit=101",
      "?estado=OTRO",
      "?externalPropertyId=",
    ]) {
      const r = await listar(auditor.token, consulta);
      expect(r.codigo, consulta).toBe(400);
    }
    expect((await e.llamar({ metodo: "GET", ruta: "/v1/expedientes" })).codigo).toBe(401);
  });
});

describe("bitácora encadenada", () => {
  it("la ven completa el auditor y el administrador; el resto, solo sus acciones", async () => {
    const auditor = await e.supabase.usuario("AUDITOR");
    const primera = await e.llamar<{
      items: Array<{ actor: string; hash: string }>;
      nextCursor: string | null;
    }>({
      metodo: "GET",
      ruta: "/v1/auditoria?limit=5",
      token: auditor.token,
      operacion: "listarAuditoria",
    });
    expect(primera.codigo).toBe(200);
    expect(primera.cuerpo.items).toHaveLength(5);
    expect(primera.cuerpo.nextCursor).not.toBeNull();
    const segunda = await e.llamar<{ items: Array<{ hash: string; prevHash: string }> }>({
      metodo: "GET",
      ruta: `/v1/auditoria?limit=5&cursor=${primera.cuerpo.nextCursor}`,
      token: auditor.token,
      operacion: "listarAuditoria",
    });
    expect(segunda.cuerpo.items[0]?.prevHash).toBe(primera.cuerpo.items.at(-1)?.hash);

    const porDocumento = await e.llamar<{ items: Array<{ entidad: string }> }>({
      metodo: "GET",
      ruta: "/v1/auditoria?entidad=documento&limit=100",
      token: auditor.token,
      operacion: "listarAuditoria",
    });
    expect(porDocumento.cuerpo.items.every((i) => i.entidad.startsWith("documento:"))).toBe(true);

    const arrendador = await e.supabase.usuario("ARRENDADOR");
    await crearExpediente(arrendador);
    const propia = await e.llamar<{ items: Array<{ actor: string; accion: string }> }>({
      metodo: "GET",
      ruta: "/v1/auditoria",
      token: arrendador.token,
      operacion: "listarAuditoria",
    });
    expect(propia.cuerpo.items).toEqual([
      expect.objectContaining({ actor: `usuario:${arrendador.id}`, accion: "expediente.creado" }),
    ]);

    expect(
      (
        await e.llamar({
          metodo: "GET",
          ruta: "/v1/auditoria",
          token: plataforma,
          operacion: "listarAuditoria",
        })
      ).codigo,
    ).toBe(403);
    for (const consulta of ["cursor=abc", "limit=0", "limit=101"]) {
      const r = await e.llamar({
        metodo: "GET",
        ruta: `/v1/auditoria?${consulta}`,
        token: auditor.token,
        operacion: "listarAuditoria",
      });
      expect(r.codigo, consulta).toBe(400);
    }
  });

  it("encadena cada evento con el hash del anterior sin datos personales", async () => {
    const eventos = await e.api.prisma.eventoAuditoria.findMany({ orderBy: { secuencia: "asc" } });
    expect(eventos.length).toBeGreaterThan(20);
    let anterior: string | null = null;
    for (const ev of eventos) {
      expect(ev.prevHash).toBe(anterior);
      expect(ev.hash).toBe(
        hashEvento({
          id: ev.id,
          prevHash: ev.prevHash as Hex | null,
          actor: ev.actor,
          accion: ev.accion,
          entidad: ev.entidad,
          ocurridoEn: ev.ocurridoEn,
          payloadHash: ev.payloadHash as Hex,
        }),
      );
      anterior = ev.hash;
    }
    const texto = JSON.stringify(eventos.map((ev) => ev.detalle));
    expect(texto).not.toContain("Persona de Prueba");
    expect(texto).not.toContain("0000000000");
  });

  it("guarda cifrados los archivos y los datos declarados", async () => {
    const parte = await e.api.prisma.parte.findFirst({ where: { datosDeclaradosCifrados: { not: null } } });
    expect(Buffer.from(parte?.datosDeclaradosCifrados ?? []).toString("latin1")).not.toContain("Persona");
    const validacion = await e.api.prisma.validacion.findFirst();
    expect(Buffer.from(validacion?.camposCifrados ?? []).toString("latin1")).not.toContain("Persona");
  });
});
