import { describe, expect, it } from "vitest";
import {
  alcanceDeCatalogo,
  alcanceDePostulaciones,
  autorizarDecision,
  autorizarLecturaInmueble,
  autorizarLecturaPostulacion,
  autorizarPostulacion,
  autorizarPublicacion,
  autorizarRetiro,
  validarCambioDeEstado,
  validarPublicacion,
} from "../../../src/domain/catalogo.js";
import { Conflicto, Prohibido, SolicitudInvalida } from "../../../src/domain/errores.js";
import type { EstadoInmueble, Inmueble, Postulacion } from "../../../src/domain/modelos.js";
import type { Principal, RolGobernanza } from "../../../src/domain/principal.js";

const T = new Date("2026-11-12T10:00:00Z");
const usuario = (id: string, rol: RolGobernanza | null): Principal => ({
  tipo: "usuario",
  id,
  rol,
  mfa: false,
});
const ADMIN = usuario("admin", "ADMIN");
const AUDITOR = usuario("auditor", "AUDITOR");
const DUENO = usuario("dueno", "ARRENDADOR");
const OTRO_ARRENDADOR = usuario("otro", "ARRENDADOR");
const INQUILINO = usuario("inquilino", "ARRENDATARIO");
const SERVICIO: Principal = { tipo: "servicio", id: "plataforma", scopes: ["expedientes:write"] };

const inmueble = (estado: EstadoInmueble = "PUBLICADO"): Inmueble => ({
  id: "inm-1",
  arrendadorId: "dueno",
  calidad: "PROPIETARIO",
  titulo: "Departamento",
  descripcion: "Departamento de prueba",
  tipo: "DEPARTAMENTO",
  sector: "Torre A",
  ciudad: "Cuenca",
  canon: 45_000n,
  deposito: 90_000n,
  habitaciones: 2,
  banos: 1,
  areaM2: 70,
  capacidad: 3,
  amoblado: false,
  admiteMascotas: true,
  disponibleDesde: "2026-12-01",
  estado,
  creadoEn: T,
  actualizadoEn: T,
});

const postulacion = (estado: Postulacion["estado"] = "ENVIADA", postulanteId = "inquilino"): Postulacion => ({
  id: "pos-1",
  inmuebleId: "inm-1",
  expedienteId: "exp-1",
  postulanteId,
  estado,
  ocupantes: 2,
  mascotas: false,
  fechaIngreso: "2026-12-01",
  datosCifrados: new Uint8Array(),
  creadaEn: T,
  actualizadaEn: T,
});

describe("catálogo de inmuebles", () => {
  it("solo los arrendadores publican", () => {
    expect(() => autorizarPublicacion(DUENO)).not.toThrow();
    for (const p of [ADMIN, INQUILINO, SERVICIO, usuario("x", null)]) {
      expect(() => autorizarPublicacion(p)).toThrow(Prohibido);
    }
  });

  it("valida canon, depósito y fecha", () => {
    const base = { canon: 1n, deposito: 0n, disponibleDesde: "2026-12-01" };
    expect(() => validarPublicacion(base)).not.toThrow();
    expect(() => validarPublicacion({ ...base, canon: 0n })).toThrow(SolicitudInvalida);
    expect(() => validarPublicacion({ ...base, deposito: -1n })).toThrow(SolicitudInvalida);
    expect(() => validarPublicacion({ ...base, disponibleDesde: "no" })).toThrow(SolicitudInvalida);
  });

  it("muestra los publicados a todos y el resto solo a su arrendador y la supervisión", () => {
    expect(() => autorizarLecturaInmueble(inmueble(), INQUILINO)).not.toThrow();
    const pausado = inmueble("PAUSADO");
    for (const p of [DUENO, ADMIN, AUDITOR]) expect(() => autorizarLecturaInmueble(pausado, p)).not.toThrow();
    expect(() => autorizarLecturaInmueble(pausado, INQUILINO)).toThrow(Prohibido);
    expect(() => autorizarLecturaInmueble(pausado, OTRO_ARRENDADOR)).toThrow(Prohibido);
  });

  it("calcula el alcance del catálogo", () => {
    expect(alcanceDeCatalogo(INQUILINO, false)).toEqual({ tipo: "publicados" });
    expect(alcanceDeCatalogo(AUDITOR, false)).toEqual({ tipo: "todos" });
    expect(alcanceDeCatalogo(DUENO, true)).toEqual({ tipo: "delArrendador", arrendadorId: "dueno" });
    expect(() => alcanceDeCatalogo(SERVICIO, true)).toThrow(SolicitudInvalida);
  });

  it("el arrendador pausa y republica; reservado no cambia", () => {
    expect(() => validarCambioDeEstado(inmueble(), DUENO, "PAUSADO")).not.toThrow();
    expect(() => validarCambioDeEstado(inmueble("PAUSADO"), ADMIN, "PUBLICADO")).not.toThrow();
    expect(() => validarCambioDeEstado(inmueble(), OTRO_ARRENDADOR, "PAUSADO")).toThrow(Prohibido);
    expect(() => validarCambioDeEstado(inmueble(), DUENO, "RESERVADO")).toThrow(SolicitudInvalida);
    expect(() => validarCambioDeEstado(inmueble("RESERVADO"), DUENO, "PUBLICADO")).toThrow(Conflicto);
  });
});

describe("postulaciones", () => {
  it("postula un arrendatario a un inmueble publicado, una vez", () => {
    expect(() => autorizarPostulacion(inmueble(), INQUILINO, [])).not.toThrow();
    expect(() => autorizarPostulacion(inmueble(), INQUILINO, [postulacion("RETIRADA")])).not.toThrow();
    expect(() => autorizarPostulacion(inmueble(), INQUILINO, [postulacion()])).toThrow(Conflicto);
    expect(() => autorizarPostulacion(inmueble(), DUENO, [])).toThrow(Prohibido);
    expect(() => autorizarPostulacion(inmueble("PAUSADO"), INQUILINO, [])).toThrow(Conflicto);
    const propio = { ...inmueble(), arrendadorId: "inquilino" };
    expect(() => autorizarPostulacion(propio, INQUILINO, [])).toThrow(Prohibido);
  });

  it("leen la postulación el postulante, el arrendador y la supervisión", () => {
    for (const p of [INQUILINO, DUENO, ADMIN, AUDITOR]) {
      expect(() => autorizarLecturaPostulacion(postulacion(), inmueble(), p)).not.toThrow();
    }
    expect(() => autorizarLecturaPostulacion(postulacion(), inmueble(), OTRO_ARRENDADOR)).toThrow(Prohibido);
  });

  it("calcula el alcance de la lista", () => {
    expect(alcanceDePostulaciones(ADMIN)).toEqual({ tipo: "todas" });
    expect(alcanceDePostulaciones(DUENO)).toEqual({ tipo: "delArrendador", arrendadorId: "dueno" });
    expect(alcanceDePostulaciones(INQUILINO)).toEqual({ tipo: "delPostulante", postulanteId: "inquilino" });
    expect(() => alcanceDePostulaciones(SERVICIO)).toThrow(Prohibido);
  });

  it("acepta solo con documentos verificados y un inmueble libre", () => {
    expect(() => autorizarDecision(postulacion(), inmueble(), DUENO, "ACEPTADA", true)).not.toThrow();
    expect(() => autorizarDecision(postulacion(), inmueble(), ADMIN, "RECHAZADA", false)).not.toThrow();
    expect(() => autorizarDecision(postulacion(), inmueble(), DUENO, "ACEPTADA", false)).toThrow(
      /todavía no están verificados/,
    );
    expect(() => autorizarDecision(postulacion(), inmueble("RESERVADO"), DUENO, "ACEPTADA", true)).toThrow(
      Conflicto,
    );
    expect(() => autorizarDecision(postulacion("RETIRADA"), inmueble(), DUENO, "RECHAZADA", true)).toThrow(
      Conflicto,
    );
    expect(() => autorizarDecision(postulacion(), inmueble(), OTRO_ARRENDADOR, "RECHAZADA", true)).toThrow(
      Prohibido,
    );
  });

  it("retira el postulante mientras espera", () => {
    expect(() => autorizarRetiro(postulacion(), INQUILINO)).not.toThrow();
    expect(() => autorizarRetiro(postulacion(), DUENO)).toThrow(Prohibido);
    expect(() => autorizarRetiro(postulacion("ACEPTADA"), INQUILINO)).toThrow(Conflicto);
  });
});
