/**
 * Resultados medidos que la tesis presenta como evidencia de cada objetivo específico. Cada cifra viene de un
 * documento del repositorio, con la versión en que se midió; la página los muestra con su fuente para que el
 * tribunal pueda revisarlos. Si una medición se repite, se actualiza aquí y en el documento de origen.
 */

const REPO = "https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/blob/main";

export interface Fuente {
  readonly texto: string;
  readonly url: string;
}

export interface Indicador {
  readonly valor: string;
  readonly etiqueta: string;
  /** Contexto de la cifra: contra qué se compara o cuál es el umbral. */
  readonly detalle: string;
  /** `limite`: un resultado que la tesis reporta como limitación, no como logro. */
  readonly tono?: "logro" | "limite";
}

export interface GrupoEvidencia {
  readonly id: "oe2" | "oe3" | "oe4";
  readonly objetivo: string;
  readonly titulo: string;
  readonly resumen: string;
  readonly indicadores: readonly Indicador[];
  readonly nota?: string;
  readonly fuentes: readonly Fuente[];
}

const ADR_0024: Fuente = {
  texto: "ADR 0024: BETO como modelo base (corpus sintético 1.1.0)",
  url: `${REPO}/docs/adr/0024-beto-como-modelo-base.md`,
};
const PRUEBAS: Fuente = {
  texto: "Resultados de rendimiento y seguridad (v0.8.0, 2026-10-30)",
  url: `${REPO}/docs/pruebas/README.md`,
};
const CAMBIOS: Fuente = { texto: "Registro de cambios", url: `${REPO}/CHANGELOG.md` };
const ADR_0030: Fuente = {
  texto: "ADR 0030: la cadena como registro de contratos; pagos como trabajo futuro",
  url: `${REPO}/docs/adr/0030-cadena-como-registro-y-pagos-como-trabajo-futuro.md`,
};

export const EVIDENCIA: readonly GrupoEvidencia[] = [
  {
    id: "oe2",
    objetivo: "OE2",
    titulo: "Validación documental con IA",
    resumen:
      "La política v3 con BETO detecta todas las alucinaciones simuladas del extractor sin mandar a revisión más documentos válidos que la política anterior.",
    indicadores: [
      {
        valor: "100 %",
        etiqueta: "Clasificación del tipo de documento",
        detalle: "Texto impreso; 97,8 % sobre la lectura de Tesseract",
      },
      {
        valor: "0,97",
        etiqueta: "F1 del NER con ruido de OCR",
        detalle: "1,00 sobre texto impreso; el modelo desde cero daba 0,61",
      },
      {
        valor: "0,4 %",
        etiqueta: "Falsas alarmas por campo",
        detalle: "2 de 486 campos sobre Tesseract; antes 3,3 %",
      },
      {
        valor: "100 %",
        etiqueta: "Alucinaciones del extractor señaladas",
        detalle: "La política v2 señalaba el 73,7 %",
      },
      {
        valor: "95,7 %",
        etiqueta: "Documentos válidos aprobados sin revisión",
        detalle: "Igual que la v2; el modelo desde cero bajaba a 80,4 %",
      },
      {
        valor: "69,2 %",
        etiqueta: "Fraudes detectados de punta a punta",
        detalle: "Documentos alterados; el forense de imagen es el siguiente frente de mejora",
        tono: "limite",
      },
    ],
    nota: "Medido sobre un corpus sintético generado en el CI. Las cifras de 1,00 dicen más de las plantillas que de documentos reales: la evaluación se repite con los documentos del piloto, solo con el modelo local.",
    fuentes: [ADR_0024],
  },
  {
    id: "oe3",
    objetivo: "OE3",
    titulo: "Contratos inteligentes en Hyperledger Besu",
    resumen:
      "La cadena es el registro inmutable de cada documento validado por la IA y de cada contrato aprobado: creación, firmas de ambas partes, activación y terminación, cubiertos por pruebas y revisados con análisis estático. Desde la v0.19.0 el módulo de pagos (depósito, pagos, mora y multas) queda apagado y pasa a trabajo futuro; su código y sus pruebas se conservan.",
    indicadores: [
      {
        valor: "55",
        etiqueta: "Pruebas de los contratos",
        detalle: "Unitarias, de fuzz e invariantes con Foundry; 8 del modo registro (v0.19.0)",
      },
      {
        valor: "99 %",
        etiqueta: "Cobertura de líneas de los contratos",
        detalle: "169 de 170 líneas; 100 % de funciones (v0.19.0)",
      },
      {
        valor: "161",
        etiqueta: "Pruebas del oráculo",
        detalle: "134 unitarias y 27 de integración contra anvil; 97 % de líneas (v0.5.0)",
      },
      {
        valor: "0",
        etiqueta: "Hallazgos de Slither sin resolver de impacto medio o alto",
        detalle: "1 medio corregido; 8 bajos y 2 informativos revisados y aceptados (v0.15.0)",
      },
    ],
    fuentes: [
      { texto: "Pruebas de los contratos", url: `${REPO}/packages/contracts/test` },
      ADR_0030,
      PRUEBAS,
      CAMBIOS,
    ],
  },
  {
    id: "oe4",
    objetivo: "OE4",
    titulo: "Oráculo, API Gateway y pruebas de carga y seguridad",
    resumen:
      "Con la carga esperada, la API responde entre 5 y 16 veces por debajo de sus objetivos de servicio, sin errores, y bajo estrés se degrada sin caerse.",
    indicadores: [
      {
        valor: "46 ms",
        etiqueta: "p95 con 50 usuarios simultáneos",
        detalle: "13 020 peticiones, 0 % de errores; objetivo de 300 ms a 1 s",
      },
      {
        valor: "0 %",
        etiqueta: "Errores bajo estrés con 400 usuarios",
        detalle: "63 812 peticiones; p95 de 1,6 s",
      },
      {
        valor: "+1,7 ms",
        etiqueta: "Costo del API Gateway",
        detalle: "Mediana por petición por TLS y proxy",
      },
      {
        valor: "81 / 81",
        etiqueta: "Controles de seguridad del gateway",
        detalle: "Cabeceras, CORS, límites, JWT alterados, IDOR y roles; TLS 7 de 7",
      },
      {
        valor: "0",
        etiqueta: "Vulnerabilidades conocidas y secretos",
        detalle: "OSV-Scanner en 714 paquetes y Gitleaks en todo el historial",
      },
      {
        valor: "139",
        etiqueta: "Pruebas de la API",
        detalle: "89 unitarias y 50 de integración; 96 % de sentencias (v0.7.0)",
      },
    ],
    fuentes: [PRUEBAS, CAMBIOS],
  },
];

/** Lo que la bitácora encadenada permite comprobar desde el navegador con la API pública del módulo. */
export interface EventoCadena {
  readonly id: string;
  readonly hash: string;
  readonly prevHash?: string | null;
}

export interface ResultadoCadena {
  readonly eventos: number;
  /** Índice del primer evento cuyo `prevHash` no apunta al anterior, o `null` si la cadena está completa. */
  readonly rotura: number | null;
  /** La página empezó en el primer evento de la bitácora (su `prevHash` es nulo). */
  readonly desdeElOrigen: boolean;
}

/**
 * Comprueba el encadenamiento de la bitácora: cada evento debe apuntar al hash del anterior. El hash propio de cada
 * evento lo recalcula la API con el detalle completo, que no sale del servidor; aquí se verifica que nadie borró,
 * insertó ni reordenó eventos.
 */
export function verificarCadena(eventos: readonly EventoCadena[]): ResultadoCadena {
  for (let i = 1; i < eventos.length; i++) {
    if (eventos[i]?.prevHash !== eventos[i - 1]?.hash) {
      return { eventos: eventos.length, rotura: i, desdeElOrigen: eventos[0]?.prevHash == null };
    }
  }
  return { eventos: eventos.length, rotura: null, desdeElOrigen: eventos[0]?.prevHash == null };
}
