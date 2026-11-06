import { describe, expect, it } from "vitest";
import { detectarMime } from "../../../src/domain/archivo.js";
import { Conflicto, Prohibido } from "../../../src/domain/errores.js";
import {
  alcanceDeListado,
  autorizarAgregarParte,
  autorizarCreacion,
  autorizarLectura,
  estadoSegunDocumentos,
  exigirEnConstruccion,
  validarNuevaParte,
} from "../../../src/domain/expediente.js";
import type {
  Documento,
  EstadoDocumento,
  EstadoExpediente,
  Expediente,
  Parte,
  RolParte,
  TipoDocumento,
} from "../../../src/domain/modelos.js";
import { politica } from "../../../src/domain/politica.js";
import { actor, type Principal, type RolGobernanza } from "../../../src/domain/principal.js";

const T = new Date("2026-10-23T10:00:00Z");

const parte = (id: string, rol: RolParte): Parte => ({
  id,
  expedienteId: "exp-1",
  externalUserId: `usuario-${id}`,
  rol,
  direccion: `0x${"1".repeat(40)}`,
  creadoEn: T,
});

function expediente(partes: Parte[], estado: EstadoExpediente = "EN_VALIDACION"): Expediente {
  return {
    id: "exp-1",
    externalPropertyId: "inmueble-1",
    estado,
    politicaVersion: 1,
    creadoPor: "servicio:plataforma",
    claveEnvuelta: new Uint8Array(),
    creadoEn: T,
    actualizadoEn: T,
    partes,
  };
}

const documento = (
  parteId: string,
  tipo: TipoDocumento,
  estado: EstadoDocumento = "ATESTADO",
): Documento => ({
  id: `${parteId}-${tipo}`,
  expedienteId: "exp-1",
  parteId,
  tipo,
  estado,
  sha256: "0x00",
  sal: "0x00",
  huella: "0x00",
  mime: "application/pdf",
  tamano: 1,
  claveAlmacen: "x",
  creadoEn: T,
  actualizadoEn: T,
});

const usuario = (id: string, rol: RolGobernanza | null): Principal => ({
  tipo: "usuario",
  id,
  rol,
  mfa: false,
});
const servicio = (scopes: string[]): Principal => ({ tipo: "servicio", id: "plataforma", scopes });

describe("estado del expediente según sus documentos", () => {
  const arrendador = parte("a", "ARRENDADOR");
  const arrendatario = parte("b", "ARRENDATARIO");
  const garante = parte("c", "GARANTE");
  const completos = [
    documento("a", "CEDULA"),
    documento("a", "CERTIFICADO_PROPIEDAD"),
    documento("b", "CEDULA"),
    documento("b", "ROL_DE_PAGOS"),
  ];

  it("está abierto sin documentos y en validación hasta completar los obligatorios", () => {
    expect(estadoSegunDocumentos(expediente([arrendador], "ABIERTO"), [])).toBe("ABIERTO");
    expect(estadoSegunDocumentos(expediente([arrendador, arrendatario]), completos.slice(0, 3))).toBe(
      "EN_VALIDACION",
    );
    expect(estadoSegunDocumentos(expediente([arrendador, arrendatario]), completos)).toBe("APROBADO");
  });

  it("exige arrendador y arrendatario, y los documentos de cada garante", () => {
    expect(estadoSegunDocumentos(expediente([arrendador]), completos.slice(0, 2))).toBe("EN_VALIDACION");
    expect(estadoSegunDocumentos(expediente([arrendador, arrendatario, garante]), completos)).toBe(
      "EN_VALIDACION",
    );
    const conGarante = [...completos, documento("c", "CEDULA"), documento("c", "ROL_DE_PAGOS")];
    expect(estadoSegunDocumentos(expediente([arrendador, arrendatario, garante]), conGarante)).toBe(
      "APROBADO",
    );
  });

  it("solo cuenta documentos atestados", () => {
    const conRevocado = [...completos.slice(0, 3), documento("b", "ROL_DE_PAGOS", "REVOCADO")];
    expect(estadoSegunDocumentos(expediente([arrendador, arrendatario]), conRevocado)).toBe("EN_VALIDACION");
  });

  it("no recalcula los estados posteriores a la aprobación", () => {
    expect(estadoSegunDocumentos(expediente([arrendador, arrendatario], "CONTRATADO"), [])).toBe(
      "CONTRATADO",
    );
    expect(() => exigirEnConstruccion(expediente([], "CERRADO"))).toThrow(Conflicto);
    expect(() => exigirEnConstruccion(expediente([], "APROBADO"))).not.toThrow();
  });
});

describe("partes del expediente", () => {
  it("admite un arrendador, un arrendatario y varios garantes, sin repetir usuarios", () => {
    const exp = expediente([parte("a", "ARRENDADOR"), parte("c", "GARANTE")]);
    expect(() => validarNuevaParte(exp, "otro", "ARRENDATARIO")).not.toThrow();
    expect(() => validarNuevaParte(exp, "otro", "GARANTE")).not.toThrow();
    expect(() => validarNuevaParte(exp, "otro", "ARRENDADOR")).toThrow(/ya tiene arrendador/);
    expect(() => validarNuevaParte(exp, "usuario-c", "ARRENDATARIO")).toThrow(/ya es parte/);
    expect(() => validarNuevaParte(expediente([], "RECHAZADO"), "otro", "GARANTE")).toThrow(Conflicto);
  });
});

describe("matriz de permisos", () => {
  const exp = expediente([parte("a", "ARRENDADOR"), parte("b", "ARRENDATARIO")]);

  it("crean expedientes el administrador, el arrendador y la plataforma con expedientes:write", () => {
    expect(() => autorizarCreacion(usuario("x", "ADMIN"))).not.toThrow();
    expect(() => autorizarCreacion(usuario("x", "ARRENDADOR"))).not.toThrow();
    expect(() => autorizarCreacion(servicio(["expedientes:write"]))).not.toThrow();
    expect(() => autorizarCreacion(servicio(["webhooks:write"]))).toThrow(Prohibido);
    expect(() => autorizarCreacion(usuario("x", "AUDITOR"))).toThrow(Prohibido);
    expect(() => autorizarCreacion(usuario("x", null))).toThrow(Prohibido);
  });

  it("leen las partes, el administrador, el auditor y quien lo creó", () => {
    const plataforma = servicio([]);
    expect(() => autorizarLectura(exp, plataforma, actor(plataforma))).not.toThrow();
    expect(() =>
      autorizarLectura(exp, usuario("usuario-b", "ARRENDATARIO"), "usuario:usuario-b"),
    ).not.toThrow();
    expect(() => autorizarLectura(exp, usuario("z", "AUDITOR"), "usuario:z")).not.toThrow();
    expect(() => autorizarLectura(exp, usuario("z", "ARRENDATARIO"), "usuario:z")).toThrow(Prohibido);
    const otro = { ...plataforma, id: "otra" };
    expect(() => autorizarLectura(exp, otro, actor(otro))).toThrow(Prohibido);
  });

  it("la bandeja muestra todo al administrador y al auditor, y al resto solo lo suyo", () => {
    expect(alcanceDeListado(usuario("a", "ADMIN"), "usuario:a")).toEqual({ tipo: "todos" });
    expect(alcanceDeListado(usuario("z", "AUDITOR"), "usuario:z")).toEqual({ tipo: "todos" });
    expect(alcanceDeListado(usuario("b", "ARRENDATARIO"), "usuario:b")).toEqual({
      tipo: "propios",
      actor: "usuario:b",
      usuarioId: "b",
    });
    expect(alcanceDeListado(usuario("c", null), "usuario:c")).toMatchObject({
      tipo: "propios",
      usuarioId: "c",
    });
    const plataforma = servicio(["expedientes:write"]);
    expect(alcanceDeListado(plataforma, actor(plataforma))).toEqual({
      tipo: "propios",
      actor: "servicio:plataforma",
    });
  });

  it("agregan partes el administrador, el arrendador del expediente y la plataforma", () => {
    expect(() => autorizarAgregarParte(exp, usuario("usuario-a", "ARRENDADOR"))).not.toThrow();
    expect(() => autorizarAgregarParte(exp, servicio(["expedientes:write"]))).not.toThrow();
    expect(() => autorizarAgregarParte(exp, usuario("x", "ADMIN"))).not.toThrow();
    expect(() => autorizarAgregarParte(exp, usuario("otro", "ARRENDADOR"))).toThrow(Prohibido);
    expect(() => autorizarAgregarParte(exp, usuario("usuario-b", "ARRENDATARIO"))).toThrow(Prohibido);
  });
});

describe("política y archivos", () => {
  it("falla con una versión de política inexistente", () => {
    expect(politica(1).tamanoMaximo).toBe(15 * 1024 * 1024);
    expect(() => politica(99)).toThrow(/v99/);
  });

  it("reconoce PDF, JPEG y PNG por su firma de bytes", () => {
    expect(detectarMime(Buffer.from("%PDF-1.7"))).toBe("application/pdf");
    expect(detectarMime(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(detectarMime(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe("image/png");
    expect(detectarMime(Buffer.from("GIF89a"))).toBeNull();
    expect(detectarMime(new Uint8Array())).toBeNull();
  });
});
