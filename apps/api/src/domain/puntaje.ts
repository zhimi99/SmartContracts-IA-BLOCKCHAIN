import type { EstadoDocumento, Fecha, HistorialArrendatario, TipoDocumento } from "./modelos.js";

/**
 * Puntaje BEMANI del postulante (ADR 0028): una suma explicable de cinco componentes, de 0 a 100, con sugerencias
 * para el arrendador. Es un apoyo a la decisión: no decide solo ni bloquea a nadie (LOPDP, art. 20), y la regla
 * que sí bloquea (aceptar sin documentos verificados) está en `catalogo.ts`.
 */
export const VERSION_PUNTAJE = "bemani-1";

/** Peso máximo de cada componente; suman 100. */
export const PESOS = {
  documentos: 35,
  capacidad: 30,
  historial: 15,
  confianzaIa: 10,
  ajuste: 10,
} as const;

export type ClaveComponente = keyof typeof PESOS;

/** Estado de la verificación documental del postulante, de lo peor a lo mejor. */
export type EstadoVerificacion = "OBSERVADA" | "REQUIERE_REVISION" | "PENDIENTE" | "EN_CURSO" | "COMPLETA";

export type NivelPuntaje = "ALTO" | "MEDIO" | "BAJO";

export type TipoSugerencia = "POSITIVA" | "ADVERTENCIA" | "RIESGO" | "ACCION";

export interface DocumentoEvaluado {
  readonly tipo: TipoDocumento;
  readonly estado: EstadoDocumento;
  /** Score de la última validación de la IA, si ya terminó. */
  readonly scoreIa?: number;
  /** Lo aprobó un administrador en la revisión humana. */
  readonly revisadoPorHumano?: boolean;
}

export interface EntradaPuntaje {
  readonly canon: bigint;
  readonly capacidad: number;
  readonly admiteMascotas: boolean;
  readonly disponibleDesde: Fecha;
  readonly ocupantes: number;
  readonly mascotas: boolean;
  readonly fechaIngreso: Fecha;
  /** Centavos. */
  readonly ingresoDeclarado: bigint;
  /** Ingreso neto leído por la IA en el rol de pagos ya verificado, en centavos. */
  readonly ingresoVerificado?: bigint;
  readonly obligatorios: readonly TipoDocumento[];
  /** El documento vigente (el más reciente) de cada tipo que subió el postulante. */
  readonly documentos: readonly DocumentoEvaluado[];
  readonly historial: HistorialArrendatario;
}

export interface Componente {
  readonly clave: ClaveComponente;
  readonly puntos: number;
  readonly maximo: number;
  readonly detalle: string;
}

export interface Sugerencia {
  readonly tipo: TipoSugerencia;
  readonly mensaje: string;
}

export interface Puntaje {
  readonly version: string;
  readonly total: number;
  readonly nivel: NivelPuntaje;
  readonly verificacion: EstadoVerificacion;
  /** Canon sobre ingreso, de 0 a 1 o más; null sin ingreso. */
  readonly relacionCanonIngreso: number | null;
  readonly componentes: readonly Componente[];
  readonly sugerencias: readonly Sugerencia[];
}

const NOMBRE_DOCUMENTO: Readonly<Record<TipoDocumento, string>> = {
  CEDULA: "la cédula",
  CONTRATO_ARRIENDO: "el contrato de arriendo",
  ROL_DE_PAGOS: "el rol de pagos",
  CERTIFICADO_PROPIEDAD: "el certificado de propiedad",
  PLANILLA_SERVICIOS: "la planilla de servicios",
};

/** Umbrales de la relación canon/ingreso: hasta 30 % es sano, sobre 50 % es riesgo de mora. */
export const UMBRALES_CAPACIDAD = { sano: 0.3, tenso: 0.4, maximo: 0.5 } as const;

/** Puntaje máximo cuando hay una alerta que no se compensa. */
export const TOPE_CON_ALERTA = 49;

/** Diferencia tolerada entre el ingreso declarado y el que leyó la IA en el rol de pagos. */
const TOLERANCIA_INGRESO = 0.15;

const redondear = (x: number) => Math.round(x * 10) / 10;
const porcentaje = (x: number) => `${Math.round(x * 100)} %`;

export function verificacionDe(
  obligatorios: readonly TipoDocumento[],
  documentos: readonly DocumentoEvaluado[],
): EstadoVerificacion {
  const vigentes = obligatorios.map((tipo) => documentos.find((d) => d.tipo === tipo));
  if (vigentes.some((d) => d?.estado === "RECHAZADO" || d?.estado === "REVOCADO")) return "OBSERVADA";
  if (vigentes.some((d) => d?.estado === "REVISION_HUMANA")) return "REQUIERE_REVISION";
  if (vigentes.every((d) => d?.estado === "ATESTADO")) return "COMPLETA";
  return vigentes.every((d) => d === undefined) ? "PENDIENTE" : "EN_CURSO";
}

export function calcularPuntaje(e: EntradaPuntaje): Puntaje {
  const sugerencias: Sugerencia[] = [];
  const verificacion = verificacionDe(e.obligatorios, e.documentos);
  const documentos = componenteDocumentos(e, sugerencias);
  const { componente: capacidad, relacion } = componenteCapacidad(e, sugerencias);
  const historial = componenteHistorial(e.historial, sugerencias);
  const confianzaIa = componenteConfianza(e);
  const ajuste = componenteAjuste(e, sugerencias);

  const componentes = [documentos, capacidad, historial, confianzaIa, ajuste];
  let total = Math.round(componentes.reduce((s, c) => s + c.puntos, 0));
  // Tres alertas no se compensan con los demás componentes y dejan el puntaje en BAJO: un documento rechazado o
  // revocado, un canon que supera la mitad del ingreso y un contrato en mora vigente dentro de BEMANI.
  const alerta =
    verificacion === "OBSERVADA" ||
    (relacion !== null && relacion > UMBRALES_CAPACIDAD.maximo) ||
    e.historial.enMora > 0;
  if (alerta) total = Math.min(total, TOPE_CON_ALERTA);
  const nivel: NivelPuntaje = total >= 75 ? "ALTO" : total >= 50 ? "MEDIO" : "BAJO";

  if (verificacion === "COMPLETA" && nivel === "ALTO") {
    sugerencias.push({
      tipo: "POSITIVA",
      mensaje: "Perfil recomendado: documentos verificados y buena capacidad de pago.",
    });
  } else if (verificacion === "COMPLETA" && nivel === "MEDIO") {
    sugerencias.push({
      tipo: "ACCION",
      mensaje: "Perfil aceptable con garantías: considere pedir un garante o un depósito adicional.",
    });
  } else if (verificacion === "COMPLETA") {
    sugerencias.push({
      tipo: "RIESGO",
      mensaje: "Puntaje bajo: no se recomienda arrendar sin garantías adicionales.",
    });
  }
  return {
    version: VERSION_PUNTAJE,
    total,
    nivel,
    verificacion,
    relacionCanonIngreso: relacion,
    componentes,
    sugerencias: ordenar(sugerencias),
  };
}

const PRIORIDAD: Readonly<Record<TipoSugerencia, number>> = {
  RIESGO: 0,
  ACCION: 1,
  ADVERTENCIA: 2,
  POSITIVA: 3,
};
const ordenar = (s: Sugerencia[]) => [...s].sort((a, b) => PRIORIDAD[a.tipo] - PRIORIDAD[b.tipo]);

/** Cada documento obligatorio suma su parte: entero si está verificado, 40 % si está en curso o en revisión. */
function componenteDocumentos(e: EntradaPuntaje, sugerencias: Sugerencia[]): Componente {
  let suma = 0;
  let verificados = 0;
  for (const tipo of e.obligatorios) {
    const d = e.documentos.find((x) => x.tipo === tipo);
    const nombre = NOMBRE_DOCUMENTO[tipo];
    if (!d) {
      sugerencias.push({ tipo: "ACCION", mensaje: `Falta que el postulante suba ${nombre}.` });
      continue;
    }
    switch (d.estado) {
      case "ATESTADO":
      case "APROBADO":
        suma += 1;
        verificados += d.estado === "ATESTADO" ? 1 : 0;
        if (d.revisadoPorHumano) {
          sugerencias.push({
            tipo: "POSITIVA",
            mensaje: `Un administrador verificó ${nombre} manualmente después de la IA.`,
          });
        }
        break;
      case "REVISION_HUMANA":
        suma += 0.4;
        sugerencias.push({
          tipo: "ADVERTENCIA",
          mensaje: `La IA no confirmó ${nombre}: un administrador lo verificará manualmente.`,
        });
        break;
      case "RECIBIDO":
      case "PROCESANDO":
        suma += 0.4;
        break;
      case "RECHAZADO":
        sugerencias.push({
          tipo: "RIESGO",
          mensaje: `La validación rechazó ${nombre}: no avance sin un documento nuevo verificado.`,
        });
        break;
      case "REVOCADO":
        sugerencias.push({
          tipo: "RIESGO",
          mensaje: `Se revocó la atestación de ${nombre}: el documento dejó de ser válido.`,
        });
        break;
    }
  }
  const total = e.obligatorios.length;
  return {
    clave: "documentos",
    puntos: redondear(total === 0 ? PESOS.documentos : (PESOS.documentos * suma) / total),
    maximo: PESOS.documentos,
    detalle: `${verificados} de ${total} documentos obligatorios verificados y atestados`,
  };
}

/**
 * Relación canon/ingreso: hasta 30 % suma todo; de 30 % a 40 % baja a la mitad; de 40 % a 50 % baja a un sexto;
 * sobre 50 % no suma. Sin el rol de pagos verificado, el ingreso declarado vale el 70 %.
 */
function componenteCapacidad(
  e: EntradaPuntaje,
  sugerencias: Sugerencia[],
): { componente: Componente; relacion: number | null } {
  let ingreso = e.ingresoDeclarado;
  let respaldo = 0.7;
  let detalleRespaldo = "ingreso declarado, sin respaldo verificado todavía";
  if (e.ingresoVerificado !== undefined && e.ingresoVerificado > 0n) {
    const declarado = Number(e.ingresoDeclarado);
    const diferencia = declarado === 0 ? 1 : Math.abs(Number(e.ingresoVerificado) - declarado) / declarado;
    respaldo = 1;
    if (diferencia <= TOLERANCIA_INGRESO) {
      detalleRespaldo = "ingreso respaldado por el rol de pagos verificado";
      sugerencias.push({
        tipo: "POSITIVA",
        mensaje: "El ingreso declarado coincide con el rol de pagos que verificó la IA.",
      });
    } else {
      // Montos en bigint: Math.min no aplica.
      if (e.ingresoVerificado < ingreso) ingreso = e.ingresoVerificado;
      detalleRespaldo = "se usa el menor entre el ingreso declarado y el del rol de pagos";
      sugerencias.push({
        tipo: "ADVERTENCIA",
        mensaje: `El ingreso declarado difiere en ${porcentaje(diferencia)} del rol de pagos verificado.`,
      });
    }
  }
  if (ingreso <= 0n) {
    sugerencias.push({ tipo: "RIESGO", mensaje: "El postulante no declaró ingresos." });
    return {
      componente: {
        clave: "capacidad",
        puntos: 0,
        maximo: PESOS.capacidad,
        detalle: "Sin ingreso declarado",
      },
      relacion: null,
    };
  }
  const relacion = Number(e.canon) / Number(ingreso);
  const { sano, tenso, maximo } = UMBRALES_CAPACIDAD;
  let fraccion: number;
  if (relacion <= sano) fraccion = 1;
  else if (relacion <= tenso) fraccion = 1 - (0.5 * (relacion - sano)) / (tenso - sano);
  else if (relacion <= maximo) fraccion = 0.5 - ((0.5 - 1 / 6) * (relacion - tenso)) / (maximo - tenso);
  else fraccion = 0;

  const texto = `El canon equivale al ${porcentaje(relacion)} del ingreso`;
  if (relacion <= sano) {
    sugerencias.push({
      tipo: "POSITIVA",
      mensaje: `${texto}: dentro de lo recomendado (hasta ${porcentaje(sano)}).`,
    });
  } else if (relacion <= maximo) {
    sugerencias.push({
      tipo: "ACCION",
      mensaje: `${texto}: considere pedir un garante o un depósito de dos meses.`,
    });
  } else {
    sugerencias.push({
      tipo: "RIESGO",
      mensaje: `${texto}: supera el ${porcentaje(maximo)} y el riesgo de mora es alto.`,
    });
  }
  return {
    componente: {
      clave: "capacidad",
      puntos: redondear(PESOS.capacidad * fraccion * respaldo),
      maximo: PESOS.capacidad,
      detalle: `Canon / ingreso = ${porcentaje(relacion)}; ${detalleRespaldo}`,
    },
    relacion: Math.round(relacion * 1000) / 1000,
  };
}

/** Sin historial suma la mitad; con historial parte del máximo y resta por mora, deuda y multas. */
function componenteHistorial(h: HistorialArrendatario, sugerencias: Sugerencia[]): Componente {
  if (h.contratos === 0) {
    return {
      clave: "historial",
      puntos: PESOS.historial / 2,
      maximo: PESOS.historial,
      detalle: "Sin contratos anteriores en BEMANI: puntaje neutro",
    };
  }
  const puntos = Math.max(0, PESOS.historial - 6 * h.enMora - 4 * h.conDeuda - 2 * h.pagosConMulta);
  if (h.enMora > 0) {
    sugerencias.push({ tipo: "RIESGO", mensaje: `Tiene ${h.enMora} contrato(s) en mora dentro de BEMANI.` });
  } else if (h.conDeuda > 0 || h.pagosConMulta > 0) {
    sugerencias.push({
      tipo: "ADVERTENCIA",
      mensaje: `Historial con ${h.pagosConMulta} pago(s) tardío(s) con multa en BEMANI.`,
    });
  } else {
    sugerencias.push({
      tipo: "POSITIVA",
      mensaje: `Historial limpio en BEMANI: ${h.pagosPuntuales} pago(s) puntual(es) en ${h.contratos} contrato(s).`,
    });
  }
  return {
    clave: "historial",
    puntos,
    maximo: PESOS.historial,
    detalle: `${h.contratos} contrato(s), ${h.pagosPuntuales} pago(s) puntual(es), ${h.pagosConMulta} con multa, ${h.enMora} en mora`,
  };
}

/** Promedio del score de la IA en los documentos obligatorios ya validados. */
function componenteConfianza(e: EntradaPuntaje): Componente {
  const scores = e.obligatorios
    .map((tipo) => e.documentos.find((d) => d.tipo === tipo))
    .filter((d) => d?.scoreIa !== undefined && d.estado !== "RECHAZADO" && d.estado !== "REVOCADO")
    .map((d) => d?.scoreIa ?? 0);
  if (scores.length === 0) {
    return {
      clave: "confianzaIa",
      puntos: 0,
      maximo: PESOS.confianzaIa,
      detalle: "La IA todavía no valida documentos",
    };
  }
  const promedio = scores.reduce((s, x) => s + x, 0) / e.obligatorios.length;
  return {
    clave: "confianzaIa",
    puntos: redondear(PESOS.confianzaIa * promedio),
    maximo: PESOS.confianzaIa,
    detalle: `Confianza media de la IA: ${porcentaje(promedio)}`,
  };
}

/** Ocupantes dentro de la capacidad (5), mascotas compatibles (3) y fecha de ingreso cercana (2). */
function componenteAjuste(e: EntradaPuntaje, sugerencias: Sugerencia[]): Componente {
  let puntos = 0;
  const notas: string[] = [];
  if (e.ocupantes <= e.capacidad) {
    puntos += 5;
  } else {
    notas.push("excede la capacidad");
    sugerencias.push({
      tipo: "ADVERTENCIA",
      mensaje: `Declara ${e.ocupantes} ocupantes y el inmueble admite ${e.capacidad}.`,
    });
  }
  if (!e.mascotas || e.admiteMascotas) {
    puntos += 3;
  } else {
    notas.push("tiene mascotas");
    sugerencias.push({ tipo: "ADVERTENCIA", mensaje: "Tiene mascotas y el inmueble no las admite." });
  }
  const dias = Math.abs(Date.parse(e.fechaIngreso) - Date.parse(e.disponibleDesde)) / 86_400_000;
  puntos += dias <= 30 ? 2 : 1;
  if (dias > 30) notas.push("ingreso a más de 30 días de la disponibilidad");
  return {
    clave: "ajuste",
    puntos,
    maximo: PESOS.ajuste,
    detalle:
      notas.length === 0
        ? "Ocupantes, mascotas y fecha de ingreso compatibles"
        : `Observaciones: ${notas.join(", ")}`,
  };
}
