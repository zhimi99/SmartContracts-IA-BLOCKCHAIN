import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { InmuebleVista } from "../../src/application/catalogo.js";
import type { PostulacionVista } from "../../src/application/postulaciones.js";
import type { DocumentoVista, ExpedienteVista, ValidacionVista } from "../../src/application/vistas.js";
import type { TipoDocumento } from "../../src/domain/modelos.js";
import { EntornoApi, pdf } from "../apoyo/entorno-api.js";
import { hasta } from "../apoyo/esperar.js";
import { MARCA } from "../apoyo/idp-simulado.js";
import type { Usuario } from "../apoyo/supabase-simulado.js";

/** Catálogo de inmuebles y postulaciones con el puntaje BEMANI (ADR 0028), sobre la API completa. */

let e: EntornoApi;
let arrendador: Usuario;
let otroArrendador: Usuario;
let ana: Usuario;
let beto: Usuario;
let carla: Usuario;
let admin: Usuario;
let auditor: Usuario;

beforeAll(async () => {
  e = await EntornoApi.iniciar();
  [arrendador, otroArrendador, ana, beto, carla, auditor] = await Promise.all([
    e.supabase.usuario("ARRENDADOR"),
    e.supabase.usuario("ARRENDADOR"),
    e.supabase.usuario("ARRENDATARIO"),
    e.supabase.usuario("ARRENDATARIO"),
    e.supabase.usuario("ARRENDATARIO"),
    e.supabase.usuario("AUDITOR"),
  ]);
  admin = await e.administrador();
});

afterAll(async () => {
  await e?.cerrar();
});

const publicacion = (cambios: Record<string, unknown> = {}) => ({
  calidad: "INMOBILIARIA",
  anunciante: "Inmobiliaria Sintética S.A.",
  titulo: "Departamento de dos habitaciones en la Torre A",
  descripcion: "Departamento con vista al parque, cerca del centro comercial.",
  tipo: "DEPARTAMENTO",
  sector: "BEMANI · Torre A · piso 4",
  ciudad: "Cuenca",
  canonMensual: { monto: "450.00", moneda: "USD" },
  deposito: { monto: "900.00", moneda: "USD" },
  habitaciones: 2,
  banos: 1,
  areaM2: 72,
  capacidad: 3,
  amoblado: false,
  admiteMascotas: false,
  disponibleDesde: "2026-12-01",
  ...cambios,
});

const solicitud = (cambios: Record<string, unknown> = {}) => ({
  nombreDeclarado: "Persona Sintética de Prueba",
  identificacionDeclarada: "1710034065",
  ingresoMensual: { monto: "1500.00", moneda: "USD" },
  ocupantes: 2,
  mascotas: false,
  fechaIngreso: "2026-12-05",
  mensaje: "Trabajo en el parque industrial y busco vivir cerca.",
  ...cambios,
});

async function publicar(token: string, cambios: Record<string, unknown> = {}) {
  return e.llamar<InmuebleVista>({
    metodo: "POST",
    ruta: "/v1/inmuebles",
    token,
    cuerpo: publicacion(cambios),
    operacion: "publicarInmueble",
  });
}

async function postular(inmuebleId: string, token: string, cambios: Record<string, unknown> = {}) {
  return e.llamar<PostulacionVista>({
    metodo: "POST",
    ruta: `/v1/inmuebles/${inmuebleId}/postulaciones`,
    token,
    cuerpo: solicitud(cambios),
    operacion: "postular",
  });
}

async function catalogo(token: string, consulta = "") {
  const r = await e.llamar<{ items: InmuebleVista[]; nextCursor: string | null }>({
    metodo: "GET",
    ruta: `/v1/inmuebles${consulta}`,
    token,
    operacion: "listarInmuebles",
  });
  expect(r.codigo).toBe(200);
  return r.cuerpo;
}

async function postulaciones(token: string, consulta = "") {
  const r = await e.llamar<{ items: PostulacionVista[]; nextCursor: string | null }>({
    metodo: "GET",
    ruta: `/v1/postulaciones${consulta}`,
    token,
    operacion: "listarPostulaciones",
  });
  expect(r.codigo).toBe(200);
  return r.cuerpo;
}

async function postulacion(id: string, token: string) {
  return e.llamar<PostulacionVista>({
    metodo: "GET",
    ruta: `/v1/postulaciones/${id}`,
    token,
    operacion: "obtenerPostulacion",
  });
}

async function decidir(id: string, token: string, decision: "ACEPTADA" | "RECHAZADA", motivo?: string) {
  return e.llamar<PostulacionVista>({
    metodo: "POST",
    ruta: `/v1/postulaciones/${id}/decision`,
    token,
    cuerpo: { decision, ...(motivo ? { motivo } : {}) },
    operacion: "decidirPostulacion",
  });
}

async function subir(expedienteId: string, token: string, tipo: TipoDocumento, marca = "") {
  const r = await e.llamar<DocumentoVista>({
    metodo: "POST",
    ruta: `/v1/expedientes/${expedienteId}/documentos`,
    token,
    formulario: { campos: { tipo }, archivo: pdf(marca) },
    operacion: "subirDocumento",
  });
  expect(r.codigo).toBe(202);
  return r.cuerpo;
}

async function expediente(id: string, token: string) {
  return e.llamar<ExpedienteVista>({
    metodo: "GET",
    ruta: `/v1/expedientes/${id}`,
    token,
    operacion: "obtenerExpediente",
  });
}

const documentoEn = (expedienteId: string, documentoId: string, token: string, estado: string) =>
  hasta(
    async () =>
      (await expediente(expedienteId, token)).cuerpo.documentos.find(
        (d) => d.id === documentoId && d.estado === estado,
      ),
    { descripcion: `documento ${documentoId} en ${estado}` },
  );

describe("catálogo de inmuebles", () => {
  it("solo un arrendador publica, y el cuerpo debe cumplir el contrato", async () => {
    expect((await publicar(ana.token)).codigo).toBe(403);
    expect((await publicar(admin.token)).codigo).toBe(403);
    expect((await publicar(arrendador.token, { canonMensual: { monto: "abc", moneda: "USD" } })).codigo).toBe(
      400,
    );
    expect((await publicar(arrendador.token, { canonMensual: { monto: "0", moneda: "USD" } })).codigo).toBe(
      400,
    );
    const r = await publicar(arrendador.token);
    expect(r.codigo).toBe(201);
    expect(r.cuerpo).toMatchObject({
      estado: "PUBLICADO",
      propio: true,
      calidad: "INMOBILIARIA",
      canonMensual: { monto: "450.00", moneda: "USD" },
      postulaciones: { total: 0, pendientes: 0 },
    });
  });

  it("muestra los publicados, filtra y pagina; el arrendador ve los suyos en cualquier estado", async () => {
    const casa = await publicar(otroArrendador.token, {
      calidad: "PROPIETARIO",
      tipo: "CASA",
      titulo: "Casa de tres habitaciones con patio",
      canonMensual: { monto: "780.00", moneda: "USD" },
      habitaciones: 3,
      admiteMascotas: true,
    });
    expect(casa.codigo).toBe(201);
    const publicados = await catalogo(ana.token);
    expect(publicados.items.map((i) => i.id)).toContain(casa.cuerpo.id);
    expect(publicados.items.every((i) => i.estado === "PUBLICADO" && !i.postulaciones)).toBe(true);
    expect(publicados.items.every((i) => i.miPostulacionId === null)).toBe(true);

    expect((await catalogo(ana.token, "?tipo=CASA")).items.map((i) => i.id)).toEqual([casa.cuerpo.id]);
    expect(
      (await catalogo(ana.token, "?canonMaximo=500")).items.every((i) => Number(i.canonMensual.monto) <= 500),
    ).toBe(true);
    expect((await catalogo(ana.token, "?habitacionesMinimas=3")).items.map((i) => i.id)).toEqual([
      casa.cuerpo.id,
    ]);
    const pagina = await catalogo(ana.token, "?limit=1");
    expect(pagina.items).toHaveLength(1);
    expect(pagina.nextCursor).not.toBeNull();
    const siguiente = await catalogo(ana.token, `?limit=1&cursor=${pagina.nextCursor}`);
    expect(siguiente.items[0]?.id).not.toBe(pagina.items[0]?.id);

    for (const consulta of [
      "?tipo=OFICINA",
      "?canonMaximo=mucho",
      "?habitacionesMinimas=-1",
      "?propios=si",
    ]) {
      const r = await e.llamar({ metodo: "GET", ruta: `/v1/inmuebles${consulta}`, token: ana.token });
      expect(r.codigo, consulta).toBe(400);
    }

    // Pausado: sale del catálogo, pero su arrendador y la supervisión lo siguen viendo.
    const pausar = (token: string, estado: string) =>
      e.llamar<InmuebleVista>({
        metodo: "POST",
        ruta: `/v1/inmuebles/${casa.cuerpo.id}/estado`,
        token,
        cuerpo: { estado },
        operacion: "cambiarEstadoInmueble",
      });
    expect((await pausar(arrendador.token, "PAUSADO")).codigo).toBe(403);
    expect((await pausar(otroArrendador.token, "PAUSADO")).cuerpo.estado).toBe("PAUSADO");
    expect((await catalogo(ana.token)).items.map((i) => i.id)).not.toContain(casa.cuerpo.id);
    const ruta = `/v1/inmuebles/${casa.cuerpo.id}`;
    expect(
      (await e.llamar({ metodo: "GET", ruta, token: ana.token, operacion: "obtenerInmueble" })).codigo,
    ).toBe(403);
    expect((await catalogo(auditor.token, "?estado=PAUSADO")).items.map((i) => i.id)).toContain(
      casa.cuerpo.id,
    );
    const propios = await catalogo(otroArrendador.token, "?propios=true");
    expect(propios.items.map((i) => [i.id, i.estado])).toEqual([[casa.cuerpo.id, "PAUSADO"]]);
    expect((await pausar(otroArrendador.token, "PUBLICADO")).cuerpo.estado).toBe("PUBLICADO");
    expect((await pausar(otroArrendador.token, "RESERVADO")).codigo).toBe(400);
    expect(
      (await e.llamar({ metodo: "GET", ruta: `/v1/inmuebles/${randomUUID()}`, token: ana.token })).codigo,
    ).toBe(404);
  });
});

describe("postulación, puntaje BEMANI y decisión del arrendador", () => {
  let inmueble: InmuebleVista;
  let deAna: PostulacionVista;
  let deBeto: PostulacionVista;
  let cedulaDeBeto: DocumentoVista;
  let deAnaRol: string;

  beforeAll(async () => {
    inmueble = (await publicar(arrendador.token, { titulo: "Suite amoblada junto al parque", tipo: "SUITE" }))
      .cuerpo;
  });

  it("el arrendatario postula una vez y su expediente queda abierto para subir documentos", async () => {
    expect((await postular(inmueble.id, arrendador.token)).codigo).toBe(403);
    expect((await postular(randomUUID(), ana.token)).codigo).toBe(404);
    expect((await postular(inmueble.id, ana.token, { identificacionDeclarada: "abc" })).codigo).toBe(400);

    const r = await postular(inmueble.id, ana.token);
    expect(r.codigo).toBe(201);
    deAna = r.cuerpo;
    expect(deAna).toMatchObject({
      estado: "ENVIADA",
      nombrePostulante: "Persona Sintética de Prueba",
      ingresoMensual: { monto: "1500.00", moneda: "USD" },
      documentos: [],
      puntaje: { version: "bemani-1", verificacion: "PENDIENTE", relacionCanonIngreso: 0.3 },
    });
    expect((await postular(inmueble.id, ana.token)).codigo).toBe(409);

    const exp = await expediente(deAna.expedienteId, ana.token);
    expect(exp.cuerpo).toMatchObject({ externalPropertyId: inmueble.id, estado: "ABIERTO" });
    expect(exp.cuerpo.partes.map((p) => p.rol)).toEqual(["ARRENDATARIO"]);
    // El arrendador todavía no es parte: ve el puntaje, no el expediente.
    expect((await expediente(deAna.expedienteId, arrendador.token)).codigo).toBe(403);

    deBeto = (await postular(inmueble.id, beto.token, { ingresoMensual: { monto: "900.00", moneda: "USD" } }))
      .cuerpo;
    const catalogoAna = await catalogo(ana.token);
    expect(catalogoAna.items.find((i) => i.id === inmueble.id)?.miPostulacionId).toBe(deAna.id);
    const propio = await e.llamar<InmuebleVista>({
      metodo: "GET",
      ruta: `/v1/inmuebles/${inmueble.id}`,
      token: arrendador.token,
      operacion: "obtenerInmueble",
    });
    expect(propio.cuerpo.postulaciones).toEqual({ total: 2, pendientes: 2 });
  });

  it("cada uno ve lo que le corresponde de las postulaciones", async () => {
    const delArrendador = await postulaciones(arrendador.token, `?inmuebleId=${inmueble.id}`);
    expect(delArrendador.items.map((p) => p.id)).toEqual([deBeto.id, deAna.id]);
    const vista = delArrendador.items[1];
    expect(vista?.nombrePostulante).toBe("Persona Sintética de Prueba");
    expect(vista?.mensaje).toContain("parque industrial");
    expect(vista?.ingresoMensual).toBeUndefined();
    expect(vista?.puntaje.relacionCanonIngreso).toBe(0.3);

    expect((await postulaciones(ana.token)).items.map((p) => p.id)).toEqual([deAna.id]);
    expect((await postulaciones(otroArrendador.token)).items).toEqual([]);
    expect((await postulacion(deAna.id, otroArrendador.token)).codigo).toBe(403);
    expect((await postulacion(deAna.id, beto.token)).codigo).toBe(403);
    const delAuditor = await postulacion(deAna.id, auditor.token);
    expect(delAuditor.codigo).toBe(200);
    expect(delAuditor.cuerpo.nombrePostulante).toBeUndefined();
    expect((await postulacion(deAna.id, admin.token)).cuerpo.ingresoMensual?.monto).toBe("1500.00");
    expect((await postulacion(randomUUID(), admin.token)).codigo).toBe(404);

    const pagina = await postulaciones(admin.token, `?inmuebleId=${inmueble.id}&estado=ENVIADA&limit=1`);
    expect(pagina.items).toHaveLength(1);
    expect(pagina.nextCursor).not.toBeNull();
    const siguiente = await postulaciones(
      admin.token,
      `?inmuebleId=${inmueble.id}&limit=1&cursor=${pagina.nextCursor}`,
    );
    expect(siguiente.items.map((p) => p.id)).toEqual([deAna.id]);
    for (const consulta of ["?estado=PERDIDA", "?inmuebleId=123"]) {
      const r = await e.llamar({ metodo: "GET", ruta: `/v1/postulaciones${consulta}`, token: admin.token });
      expect(r.codigo, consulta).toBe(400);
    }
  });

  it("no se acepta sin documentos verificados; si la IA no confirma, verifica el administrador", async () => {
    expect((await decidir(deAna.id, arrendador.token, "ACEPTADA")).codigo).toBe(409);

    const cedula = await subir(deAna.expedienteId, ana.token, "CEDULA");
    const rol = await subir(deAna.expedienteId, ana.token, "ROL_DE_PAGOS", MARCA.revision);
    deAnaRol = rol.id;
    await documentoEn(deAna.expedienteId, cedula.id, ana.token, "ATESTADO");
    await documentoEn(deAna.expedienteId, rol.id, ana.token, "REVISION_HUMANA");

    // El archivo lo ven el titular, el administrador y el dueño del inmueble postulado (ADR 0029).
    const archivo = (token: string, id = rol.id) => e.descargar(`/v1/documentos/${id}/archivo`, token);
    for (const quien of [ana, admin, arrendador]) {
      const r = await archivo(quien.token);
      expect(r.codigo).toBe(200);
      expect(r.cabeceras["content-type"]).toBe("application/pdf");
      expect(r.cabeceras["cache-control"]).toBe("no-store, private");
      expect(r.cabeceras["content-disposition"]).toMatch(
        /^inline; filename="rol_de_pagos-[0-9a-f]{8}\.pdf"$/,
      );
      expect(`0x${createHash("sha256").update(r.datos).digest("hex")}`).toBe(rol.sha256);
    }
    for (const quien of [otroArrendador, beto, auditor])
      expect((await archivo(quien.token)).codigo).toBe(403);
    expect((await archivo(admin.token, randomUUID())).codigo).toBe(404);
    const consultas = await e.llamar<{ items: { accion: string; actor: string }[] }>({
      metodo: "GET",
      ruta: `/v1/auditoria?entidad=documento:${rol.id}`,
      token: auditor.token,
      operacion: "listarAuditoria",
    });
    expect(
      consultas.cuerpo.items.filter((i) => i.accion === "documento.consultado").map((i) => i.actor),
    ).toEqual(expect.arrayContaining([ana, admin, arrendador].map((u) => `usuario:${u.id}`)));
    // Beto también sube su cédula: el dueño la ve mientras su postulación siga en evaluación.
    cedulaDeBeto = await subir(deBeto.expedienteId, beto.token, "CEDULA");
    expect((await archivo(arrendador.token, cedulaDeBeto.id)).codigo).toBe(200);

    const enRevision = (await postulacion(deAna.id, arrendador.token)).cuerpo;
    expect(enRevision.puntaje.verificacion).toBe("REQUIERE_REVISION");
    expect(enRevision.documentos).toEqual(
      expect.arrayContaining([
        { id: cedula.id, tipo: "CEDULA", estado: "ATESTADO", scoreIa: 0.95, revisadoPorHumano: false },
        {
          id: rol.id,
          tipo: "ROL_DE_PAGOS",
          estado: "REVISION_HUMANA",
          scoreIa: 0.7,
          revisadoPorHumano: false,
        },
      ]),
    );
    expect(enRevision.puntaje.sugerencias).toContainEqual({
      tipo: "ADVERTENCIA",
      mensaje: "La IA no confirmó el rol de pagos: un administrador lo verificará manualmente.",
    });
    expect((await decidir(deAna.id, arrendador.token, "ACEPTADA")).codigo).toBe(409);

    // Verificación manual del administrador (ADR 0015).
    const validacion = await e.llamar<ValidacionVista>({
      metodo: "GET",
      ruta: `/v1/documentos/${rol.id}/validacion`,
      token: admin.token,
      operacion: "obtenerValidacion",
    });
    const revision = await e.llamar<ValidacionVista>({
      metodo: "POST",
      ruta: `/v1/validaciones/${validacion.cuerpo.id}/decision`,
      token: admin.token,
      cuerpo: { decision: "APROBADO", motivo: "Rol de pagos confirmado con el empleador" },
      operacion: "decidirRevision",
    });
    expect(revision.codigo).toBe(200);
    await documentoEn(deAna.expedienteId, rol.id, ana.token, "ATESTADO");

    const verificada = (await postulacion(deAna.id, arrendador.token)).cuerpo;
    expect(verificada.puntaje.verificacion).toBe("COMPLETA");
    expect(verificada.documentos.find((d) => d.tipo === "ROL_DE_PAGOS")?.revisadoPorHumano).toBe(true);
    // El rol de pagos simulado dice 1.500,00: coincide con lo declarado y respalda la capacidad de pago.
    expect(verificada.puntaje.componentes.find((c) => c.clave === "capacidad")).toMatchObject({ puntos: 30 });
    expect(verificada.puntaje.sugerencias.map((s) => s.mensaje)).toEqual(
      expect.arrayContaining([
        "El ingreso declarado coincide con el rol de pagos que verificó la IA.",
        "Un administrador verificó el rol de pagos manualmente después de la IA.",
      ]),
    );
    expect(verificada.puntaje.nivel).toBe("ALTO");
  });

  it("al aceptar, el arrendador entra al expediente, el inmueble se reserva y se cierran las demás", async () => {
    expect((await decidir(deAna.id, otroArrendador.token, "ACEPTADA")).codigo).toBe(403);
    const r = await decidir(deAna.id, arrendador.token, "ACEPTADA", "Perfil verificado");
    expect(r.codigo).toBe(200);
    expect(r.cuerpo).toMatchObject({ estado: "ACEPTADA", motivoDecision: "Perfil verificado" });
    expect(r.cuerpo.decididaEn).toBeDefined();
    expect((await decidir(deAna.id, arrendador.token, "RECHAZADA")).codigo).toBe(409);

    const exp = await expediente(deAna.expedienteId, arrendador.token);
    expect(exp.codigo).toBe(200);
    expect(exp.cuerpo.partes.map((p) => p.rol)).toEqual(["ARRENDATARIO", "ARRENDADOR"]);
    expect(exp.cuerpo.estado).toBe("EN_VALIDACION");

    const deBetoAhora = (await postulacion(deBeto.id, beto.token)).cuerpo;
    expect(deBetoAhora).toMatchObject({
      estado: "RECHAZADA",
      motivoDecision: "El inmueble se reservó para otro postulante",
    });
    expect((await expediente(deBeto.expedienteId, beto.token)).cuerpo.estado).toBe("RECHAZADO");
    // Con la postulación rechazada, el dueño ya no ve sus documentos; el titular y el administrador sí.
    const deBetoArchivo = (token: string) => e.descargar(`/v1/documentos/${cedulaDeBeto.id}/archivo`, token);
    expect((await deBetoArchivo(arrendador.token)).codigo).toBe(403);
    expect((await deBetoArchivo(beto.token)).codigo).toBe(200);
    expect((await deBetoArchivo(admin.token)).codigo).toBe(200);
    // Al aceptar, el arrendador es parte del expediente de Ana y sigue viendo sus documentos.
    expect((await e.descargar(`/v1/documentos/${deAnaRol}/archivo`, arrendador.token)).codigo).toBe(200);
    // Con el expediente rechazado, ya no se suben documentos.
    const tarde = await e.llamar({
      metodo: "POST",
      ruta: `/v1/expedientes/${deBeto.expedienteId}/documentos`,
      token: beto.token,
      formulario: { campos: { tipo: "CEDULA" }, archivo: pdf() },
    });
    expect(tarde.codigo).toBe(409);

    const reservado = await e.llamar<InmuebleVista>({
      metodo: "GET",
      ruta: `/v1/inmuebles/${inmueble.id}`,
      token: arrendador.token,
      operacion: "obtenerInmueble",
    });
    expect(reservado.cuerpo).toMatchObject({
      estado: "RESERVADO",
      postulaciones: { total: 2, pendientes: 0 },
    });
    expect((await postular(inmueble.id, carla.token)).codigo).toBe(409);
    const cambio = await e.llamar({
      metodo: "POST",
      ruta: `/v1/inmuebles/${inmueble.id}/estado`,
      token: arrendador.token,
      cuerpo: { estado: "PUBLICADO" },
    });
    expect(cambio.codigo).toBe(409);

    const bitacora = await e.llamar<{ items: { accion: string; entidad: string }[] }>({
      metodo: "GET",
      ruta: `/v1/auditoria?entidad=postulacion`,
      token: auditor.token,
      operacion: "listarAuditoria",
    });
    expect(bitacora.cuerpo.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accion: "postulacion.aceptada", entidad: `postulacion:${deAna.id}` }),
        expect.objectContaining({ accion: "postulacion.rechazada", entidad: `postulacion:${deBeto.id}` }),
      ]),
    );
  });

  it("el postulante retira su postulación y puede volver a postular; el arrendador puede rechazar", async () => {
    const otro = (await publicar(arrendador.token, { admiteMascotas: true })).cuerpo;
    const primera = (await postular(otro.id, carla.token, { mascotas: true })).cuerpo;
    const retirar = (id: string, token: string) =>
      e.llamar<PostulacionVista>({
        metodo: "POST",
        ruta: `/v1/postulaciones/${id}/retiro`,
        token,
        operacion: "retirarPostulacion",
      });
    expect((await retirar(primera.id, arrendador.token)).codigo).toBe(403);
    const retirada = await retirar(primera.id, carla.token);
    expect(retirada.codigo).toBe(200);
    expect(retirada.cuerpo.estado).toBe("RETIRADA");
    expect((await retirar(primera.id, carla.token)).codigo).toBe(409);
    expect((await expediente(primera.expedienteId, carla.token)).cuerpo.estado).toBe("CERRADO");

    const segunda = await postular(otro.id, carla.token, {
      ingresoMensual: { monto: "800.00", moneda: "USD" },
    });
    expect(segunda.codigo).toBe(201);
    expect(segunda.cuerpo.puntaje.sugerencias[0]?.tipo).toBe("RIESGO");
    expect(segunda.cuerpo.puntaje.total).toBeLessThanOrEqual(49);
    const rechazo = await decidir(
      segunda.cuerpo.id,
      admin.token,
      "RECHAZADA",
      "Capacidad de pago insuficiente",
    );
    expect(rechazo.codigo).toBe(200);
    expect(rechazo.cuerpo.estado).toBe("RECHAZADA");
    expect((await expediente(segunda.cuerpo.expedienteId, carla.token)).cuerpo.estado).toBe("RECHAZADO");
  });
});
