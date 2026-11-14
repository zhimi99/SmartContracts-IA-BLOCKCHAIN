import { describe, expect, it } from "vitest";
import { autorizarVerArchivo, type ContextoArchivo } from "../../../src/domain/acceso-archivo.js";
import { Prohibido } from "../../../src/domain/errores.js";
import type { Documento, Expediente, Inmueble, Parte, Postulacion } from "../../../src/domain/modelos.js";
import type { Principal, RolGobernanza } from "../../../src/domain/principal.js";

const T = new Date("2026-11-14T10:00:00Z");
const usuario = (id: string, rol: RolGobernanza | null): Principal => ({
  tipo: "usuario",
  id,
  rol,
  mfa: false,
});
const ADMIN = usuario("admin", "ADMIN");
const AUDITOR = usuario("auditor", "AUDITOR");
const DUENO = usuario("dueno", "ARRENDADOR");
const OTRO = usuario("otro", "ARRENDADOR");
const INQUILINO = usuario("inquilino", "ARRENDATARIO");
const SERVICIO: Principal = { tipo: "servicio", id: "plataforma", scopes: ["expedientes:write"] };

const parte = (id: string, externalUserId: string, rol: Parte["rol"]): Parte => ({
  id,
  expedienteId: "exp-1",
  externalUserId,
  rol,
  direccion: `0x${"a".repeat(40)}`,
  creadoEn: T,
});
const expediente = (partes: Parte[]): Expediente => ({
  id: "exp-1",
  externalPropertyId: "inm-1",
  estado: "EN_VALIDACION",
  politicaVersion: 1,
  creadoPor: "usuario:inquilino",
  claveEnvuelta: new Uint8Array(),
  creadoEn: T,
  actualizadoEn: T,
  partes,
});
const documento = (parteId: string): Documento => ({
  id: "doc-1",
  expedienteId: "exp-1",
  parteId,
  tipo: "CEDULA",
  estado: "REVISION_HUMANA",
  sha256: `0x${"1".repeat(64)}`,
  sal: `0x${"2".repeat(64)}`,
  huella: `0x${"3".repeat(64)}`,
  mime: "application/pdf",
  tamano: 10,
  claveAlmacen: "x",
  creadoEn: T,
  actualizadoEn: T,
});
const inmueble = { id: "inm-1", arrendadorId: "dueno" } as Inmueble;
const postulacion = (estado: Postulacion["estado"]) =>
  ({
    id: "pos-1",
    inmuebleId: "inm-1",
    expedienteId: "exp-1",
    postulanteId: "inquilino",
    estado,
  }) as Postulacion;

const INQ = parte("p-inq", "inquilino", "ARRENDATARIO");
const ARR = parte("p-arr", "dueno", "ARRENDADOR");

const deCatalogo = (estado: Postulacion["estado"]): ContextoArchivo => ({
  expediente: expediente([INQ]),
  documento: documento(INQ.id),
  postulacion: { postulacion: postulacion(estado), inmueble },
});

describe("acceso al archivo de un documento (ADR 0029)", () => {
  it("el administrador y el titular siempre lo ven", () => {
    const c = deCatalogo("RECHAZADA");
    expect(autorizarVerArchivo(c, ADMIN)).toBe("ADMINISTRADOR");
    expect(autorizarVerArchivo(c, INQUILINO)).toBe("TITULAR");
  });

  it("el dueño del inmueble lo ve mientras la postulación siga viva", () => {
    expect(autorizarVerArchivo(deCatalogo("ENVIADA"), DUENO)).toBe("ARRENDADOR_INMUEBLE");
    expect(autorizarVerArchivo(deCatalogo("ACEPTADA"), DUENO)).toBe("ARRENDADOR_INMUEBLE");
    for (const estado of ["RECHAZADA", "RETIRADA"] as const) {
      expect(() => autorizarVerArchivo(deCatalogo(estado), DUENO)).toThrow(Prohibido);
    }
    expect(() => autorizarVerArchivo(deCatalogo("ENVIADA"), OTRO)).toThrow(Prohibido);
  });

  it("el arrendador del expediente ve los del arrendatario, no al revés", () => {
    const exp = expediente([ARR, INQ]);
    expect(autorizarVerArchivo({ expediente: exp, documento: documento(INQ.id) }, DUENO)).toBe(
      "ARRENDADOR_EXPEDIENTE",
    );
    expect(() => autorizarVerArchivo({ expediente: exp, documento: documento(ARR.id) }, INQUILINO)).toThrow(
      Prohibido,
    );
  });

  it("el auditor, una cuenta de servicio y un usuario sin relación no lo ven", () => {
    for (const p of [AUDITOR, SERVICIO, OTRO, usuario("x", null)]) {
      expect(() => autorizarVerArchivo(deCatalogo("ENVIADA"), p)).toThrow(Prohibido);
    }
  });
});
