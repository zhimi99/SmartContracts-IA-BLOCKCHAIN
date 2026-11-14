import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => cleanup());

/**
 * En jsdom, `FormData` es el de jsdom y `Request` el de Node: Node no reconoce ese formulario y lo
 * serializaría como texto. Las pruebas conservan el formulario original para que la API falsa lo lea,
 * como lo haría el navegador con el multipart.
 */
export const FORMULARIO = Symbol("formulario");
const RequestNode = globalThis.Request;
globalThis.Request = class extends RequestNode {
  readonly [FORMULARIO]?: FormData;
  constructor(entrada: RequestInfo | URL, init?: RequestInit) {
    const formulario = init?.body instanceof FormData ? init.body : undefined;
    super(entrada, formulario ? { ...init, body: null } : init);
    if (formulario) this[FORMULARIO] = formulario;
  }
} as typeof Request;

/** jsdom no implementa las URL `blob:`; el visor de documentos solo necesita crearlas y liberarlas. */
let siguienteBlob = 0;
URL.createObjectURL ??= () => `blob:prueba/${++siguienteBlob}`;
URL.revokeObjectURL ??= () => undefined;
