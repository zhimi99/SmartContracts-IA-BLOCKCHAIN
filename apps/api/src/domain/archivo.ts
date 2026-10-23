/** Formatos que acepta el contrato (`subirDocumento`): PDF, JPEG y PNG, reconocidos por su firma de bytes. */
const FIRMAS: readonly { readonly mime: string; readonly bytes: readonly number[] }[] = [
  { mime: "application/pdf", bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  { mime: "image/jpeg", bytes: [0xff, 0xd8, 0xff] },
  { mime: "image/png", bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
];

/** El tipo real del archivo, sin confiar en la extensión ni en el `Content-Type` que envía el cliente. */
export function detectarMime(datos: Uint8Array): string | null {
  return FIRMAS.find(({ bytes }) => bytes.every((b, i) => datos[i] === b))?.mime ?? null;
}
