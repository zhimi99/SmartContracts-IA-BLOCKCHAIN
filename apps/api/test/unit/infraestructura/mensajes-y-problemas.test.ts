import atestar from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.atestar-documento.json" with {
  type: "json",
};
import atestarRevision from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.atestar-documento.revision.json" with {
  type: "json",
};
import operarActivar from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.operar-arriendo.activar.json" with {
  type: "json",
};
import operarCrear from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.operar-arriendo.crear.json" with {
  type: "json",
};
import operarFirmar from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.operar-arriendo.firmar.json" with {
  type: "json",
};
import operarLiquidarDeuda from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.operar-arriendo.liquidar-deuda.json" with {
  type: "json",
};
import operarMarcarMora from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.operar-arriendo.marcar-mora.json" with {
  type: "json",
};
import operarRegistrarPago from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.operar-arriendo.registrar-pago.json" with {
  type: "json",
};
import operarTerminar from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.operar-arriendo.terminar.json" with {
  type: "json",
};
import resultado from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.resultado-atestacion.json" with {
  type: "json",
};
import rechazado from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.resultado-atestacion.rechazado.json" with {
  type: "json",
};
import revisado from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.resultado-atestacion.revisado.json" with {
  type: "json",
};
import revocacionRechazada from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.resultado-atestacion.revocacion-rechazada.json" with {
  type: "json",
};
import revocado from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.resultado-atestacion.revocado.json" with {
  type: "json",
};
import resultadoCrear from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.resultado-operacion.crear.json" with {
  type: "json",
};
import resultadoOperacion from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.resultado-operacion.json" with {
  type: "json",
};
import resultadoRechazado from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.resultado-operacion.rechazada.json" with {
  type: "json",
};
import revocar from "@gobernanza/api-contract/events/internos/ejemplos/oraculo.revocar-atestacion.json" with {
  type: "json",
};
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import {
  ArchivoDemasiadoGrande,
  DocumentoNoProcesable,
  NoEncontrado,
  PagosDeshabilitados,
  TipoDeArchivoNoSoportado,
} from "../../../src/domain/errores.js";
import type { MensajeSaliente } from "../../../src/domain/puertos.js";
import {
  aEventoDominio,
  aResultadoOperacion,
  aResultadoOraculo,
  MensajeInvalido,
  validarSaliente,
} from "../../../src/infrastructure/cola/mensajes.js";
import { validarCuerpo, validarEsquema } from "../../../src/infrastructure/http/contrato.js";
import {
  aProblema,
  FiltroProblemas,
  IdempotenciaReutilizada,
  PeticionFueraDeContrato,
} from "../../../src/infrastructure/http/problemas.js";

describe("mensajes internos con el oráculo", () => {
  it("acepta los ejemplos del contrato que la API publica", () => {
    for (const datos of [atestar, atestarRevision]) {
      expect(() =>
        validarSaliente({ destino: "oraculo.atestaciones", trabajo: "atestar-documento", datos }),
      ).not.toThrow();
    }
    expect(() =>
      validarSaliente({ destino: "oraculo.atestaciones", trabajo: "revocar-atestacion", datos: revocar }),
    ).not.toThrow();
    for (const datos of [
      operarActivar,
      operarCrear,
      operarFirmar,
      operarLiquidarDeuda,
      operarMarcarMora,
      operarRegistrarPago,
      operarTerminar,
    ]) {
      expect(() =>
        validarSaliente({ destino: "oraculo.atestaciones", trabajo: "operar-arriendo", datos }),
      ).not.toThrow();
    }
  });

  it("falla dentro del caso de uso si un mensaje saliente no cumple el contrato", () => {
    const { decisionAdministrador: _, ...sinDecision } = atestarRevision;
    const mensaje = { destino: "oraculo.atestaciones", trabajo: "atestar-documento", datos: sinDecision };
    expect(() => validarSaliente(mensaje as MensajeSaliente)).toThrow(MensajeInvalido);
    expect(() =>
      validarSaliente({
        destino: "api.validaciones",
        trabajo: "validar-documento",
        datos: { documentoId: "x" },
      }),
    ).not.toThrow();
  });

  it("convierte cada desenlace del oráculo al dominio", () => {
    expect(aResultadoOraculo(resultado)).toMatchObject({
      estado: "ATESTADO",
      documentoId: resultado.documentoId,
      ocurridoEn: new Date(resultado.ocurridoEn),
      easUid: resultado.easUid.toLowerCase(),
      receptor: resultado.receptor.toLowerCase(),
    });
    expect(aResultadoOraculo(revisado)).toHaveProperty("revisor", revisado.revisor?.toLowerCase());
    expect(aResultadoOraculo(revocado)).toMatchObject({
      estado: "REVOCADO",
      revocador: revocado.revocador.toLowerCase(),
    });
    expect(aResultadoOraculo(rechazado)).toMatchObject({ estado: "RECHAZADO", motivo: rechazado.motivo });
    expect(aResultadoOraculo(revocacionRechazada)).toMatchObject({ estado: "REVOCACION_RECHAZADA" });
    expect(aResultadoOraculo({ ...rechazado, detalle: "revert" })).toHaveProperty("detalle", "revert");
  });

  it("convierte el resultado de cada operación del arriendo con los montos en centavos", () => {
    expect(aResultadoOperacion(resultadoOperacion)).toEqual({
      estado: "EJECUTADA",
      operacionId: resultadoOperacion.operacionId,
      contratoId: resultadoOperacion.contratoId,
      tipo: "REGISTRAR_PAGO",
      ocurridoEn: new Date(resultadoOperacion.ocurridoEn),
      leaseId: "7",
      txHash: resultadoOperacion.txHash,
      bloque: 41_877,
      efecto: { periodo: 2, multa: 2_250n },
      arriendo: { estado: "ACTIVO", periodosPagados: 3, deuda: 2_250n },
      autorizador: resultadoOperacion.autorizador.toLowerCase(),
    });
    expect(aResultadoOperacion(resultadoCrear)).toMatchObject({ tipo: "CREAR", efecto: {} });
    expect(
      aResultadoOperacion({
        ...resultadoCrear,
        operacion: "TERMINAR",
        efecto: { aArrendador: "1250", aArrendatario: "88750", firmante: operarFirmar.parametros.firmante },
      }),
    ).toMatchObject({
      efecto: {
        aArrendador: 1_250n,
        aArrendatario: 88_750n,
        firmante: operarFirmar.parametros.firmante.toLowerCase(),
      },
    });
    expect(aResultadoOperacion(resultadoRechazado)).toEqual({
      estado: "RECHAZADA",
      operacionId: resultadoRechazado.operacionId,
      contratoId: resultadoRechazado.contratoId,
      tipo: "REGISTRAR_PAGO",
      ocurridoEn: new Date(resultadoRechazado.ocurridoEn),
      motivo: "PERIODO_NO_PENDIENTE",
      detalle: resultadoRechazado.detalle,
    });
    expect(aResultadoOperacion({ ...resultadoRechazado, txHash: resultadoCrear.txHash })).toHaveProperty(
      "txHash",
      resultadoCrear.txHash,
    );
  });

  it("no reintenta mensajes que no cumplen el contrato", () => {
    expect(() => aResultadoOperacion({ ...resultadoOperacion, arriendo: undefined })).toThrow(
      MensajeInvalido,
    );
    expect(() => aResultadoOraculo({ ...resultado, estado: "DESCONOCIDO" })).toThrow(MensajeInvalido);
    expect(() => aEventoDominio({ id: "x", type: "documento.validado" })).toThrow(MensajeInvalido);
  });
});

describe("validación desde el contrato", () => {
  it("valida cuerpos y esquemas con openapi.yaml", () => {
    expect(validarCuerpo("crearExpediente", { externalPropertyId: "inmueble-1" })).toEqual({
      valido: true,
      errores: [],
    });
    expect(validarCuerpo("crearExpediente", { otro: 1 }).errores).toContain(
      "(cuerpo) must have required property 'externalPropertyId'",
    );
    expect(validarEsquema("TipoDocumento", "CEDULA").valido).toBe(true);
    expect(() => validarEsquema("NoExiste", 1)).toThrow(/no define NoExiste/);
  });
});

describe("problemas RFC 9457", () => {
  it.each([
    [new IdempotenciaReutilizada("x"), 422, "idempotencia-reutilizada"],
    [new NoEncontrado("x"), 404, "no-encontrado"],
    [new ArchivoDemasiadoGrande("x"), 413, "archivo-demasiado-grande"],
    [new TipoDeArchivoNoSoportado("x"), 415, "tipo-no-soportado"],
    [new DocumentoNoProcesable("x"), 422, "documento-no-procesable"],
    [new PagosDeshabilitados(), 409, "pagos-deshabilitados"],
  ])("traduce %s por su clase", (error, status, slug) => {
    expect(aProblema(error)).toMatchObject({
      status,
      type: `https://gobernanza.smartuz.net/problemas/${slug}`,
    });
  });

  it("incluye los errores de contrato y traduce errores de Nest y de Fastify", () => {
    expect(aProblema(new PeticionFueraDeContrato(["/tipo no válido"]))).toMatchObject({
      status: 400,
      errores: ["/tipo no válido"],
    });
    expect(aProblema(new NotFoundException("Cannot GET /x"))).toMatchObject({
      status: 404,
      type: "about:blank",
    });
    expect(aProblema(new BadRequestException())).toMatchObject({ status: 400 });
    const fastify = Object.assign(new Error("request file too large"), { statusCode: 413 });
    expect(aProblema(fastify)).toEqual({
      type: "about:blank",
      title: "Solicitud rechazada",
      status: 413,
      detail: "request file too large",
    });
    expect(aProblema(Object.assign(new Error("caído"), { statusCode: 503 }))).toBeNull();
    expect(aProblema(new Error("inesperado"))).toBeNull();
    expect(aProblema(null)).toBeNull();
  });

  it("responde 500 sin detalles y registra el error inesperado", () => {
    const registro = { error: vi.fn() };
    const respuesta = { status: vi.fn(), type: vi.fn(), send: vi.fn() };
    respuesta.status.mockReturnValue(respuesta);
    respuesta.type.mockReturnValue(respuesta);
    const host = {
      switchToHttp: () => ({ getResponse: () => respuesta, getRequest: () => ({ url: "/v1/x?y=1" }) }),
    };
    new FiltroProblemas(registro as never).catch(new Error("secreto interno"), host as never);
    expect(respuesta.status).toHaveBeenCalledWith(500);
    expect(respuesta.type).toHaveBeenCalledWith("application/problem+json");
    expect(respuesta.send).toHaveBeenCalledWith({
      type: "about:blank",
      title: "Error interno",
      status: 500,
      detail: "Ocurrió un error inesperado",
      instance: "/v1/x",
    });
    expect(registro.error).toHaveBeenCalledOnce();
  });
});
