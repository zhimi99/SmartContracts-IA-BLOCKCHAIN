/**
 * Archivos de los documentos en el modo simulado (ADR 0029). Los que sube el visitante se guardan tal cual en su
 * navegador; los sembrados, o los que no caben en el almacenamiento, se muestran como un espécimen PDF sintético
 * generado al vuelo, sin datos de personas reales.
 */

const CLAVE = "gobernanza.simulador.archivos.v1";
/** Tope por archivo para guardarlo en `localStorage` (en base64 ocupa un tercio más). */
const TOPE_BYTES = 1_500_000;

export interface ArchivoSimulado {
  readonly datos: Uint8Array;
  readonly tipo: string;
}

interface Guardado {
  readonly tipo: string;
  readonly base64: string;
}

const aBase64 = (datos: Uint8Array) => {
  let binario = "";
  for (let i = 0; i < datos.length; i += 0x8000) {
    binario += String.fromCharCode(...datos.subarray(i, i + 0x8000));
  }
  return btoa(binario);
};
const deBase64 = (texto: string) => Uint8Array.from(atob(texto), (c) => c.charCodeAt(0));

export class AlmacenArchivos {
  private readonly enMemoria = new Map<string, ArchivoSimulado>();

  constructor(private readonly persistir: boolean) {}

  guardar(documentoId: string, archivo: ArchivoSimulado): void {
    this.enMemoria.set(documentoId, archivo);
    if (!this.persistir || archivo.datos.byteLength > TOPE_BYTES) return;
    try {
      const todos = this.leerTodos();
      todos[documentoId] = { tipo: archivo.tipo, base64: aBase64(archivo.datos) };
      localStorage.setItem(CLAVE, JSON.stringify(todos));
    } catch {
      // Sin espacio o sin almacenamiento: el archivo vive en memoria hasta recargar y luego se ve el espécimen.
    }
  }

  leer(documentoId: string): ArchivoSimulado | undefined {
    const enMemoria = this.enMemoria.get(documentoId);
    if (enMemoria || !this.persistir) return enMemoria;
    try {
      const guardado = this.leerTodos()[documentoId];
      return guardado && { tipo: guardado.tipo, datos: deBase64(guardado.base64) };
    } catch {
      return undefined;
    }
  }

  vaciar(): void {
    this.enMemoria.clear();
    try {
      localStorage.removeItem(CLAVE);
    } catch {
      // Sin almacenamiento: no hay nada que borrar.
    }
  }

  private leerTodos(): Record<string, Guardado> {
    const texto = localStorage.getItem(CLAVE);
    return texto ? (JSON.parse(texto) as Record<string, Guardado>) : {};
  }
}

/** Texto PDF en WinAnsi: escapa los delimitadores y deja fuera lo que no es Latin-1. */
const textoPdf = (t: string) => t.replace(/[\\()]/g, (c) => `\\${c}`).replace(/[^\x20-\xff]/g, "?");

/**
 * PDF de una página con un encabezado, líneas de texto y una marca de agua «ESPÉCIMEN». Se arma a mano, con
 * Helvetica y la tabla de referencias calculada, para no sumar una biblioteca a la consola.
 */
export function pdfSintetico(titulo: string, lineas: readonly string[]): Uint8Array {
  const contenido = [
    "q 0.93 0.95 0.98 rg 36 690 540 100 re f Q",
    "BT /F2 20 Tf 0.06 0.24 0.45 rg 56 750 Td",
    `(${textoPdf(titulo)}) Tj ET`,
    "BT /F1 10 Tf 0.35 0.4 0.47 rg 56 728 Td (Gobernanza BEMANI - consola de demostracion) Tj ET",
    ...lineas.map((l, i) => `BT /F1 13 Tf 0.1 0.12 0.16 rg 56 ${650 - i * 26} Td (${textoPdf(l)}) Tj ET`),
    "q 0.85 0.2 0.2 rg BT /F2 64 Tf 0.7 0.7 -0.7 0.7 150 260 Tm (ESPECIMEN) Tj ET Q",
    "BT /F1 9 Tf 0.45 0.45 0.45 rg 56 60 Td",
    `(${textoPdf("Documento sintético generado por el simulador. Sin validez legal ni datos de personas reales.")}) Tj ET`,
  ].join("\n");
  const objetos = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>",
    `<< /Length ${contenido.length} >>\nstream\n${contenido}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
  ];
  let pdf = "%PDF-1.4\n";
  const posiciones: number[] = [];
  objetos.forEach((o, i) => {
    posiciones.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`;
  for (const p of posiciones) pdf += `${String(p).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // Un carácter por byte (Latin-1): las posiciones de la tabla coinciden con los bytes.
  return Uint8Array.from(pdf, (c) => c.charCodeAt(0) & 0xff);
}
