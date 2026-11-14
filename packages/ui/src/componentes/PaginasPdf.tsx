/// <reference path="./pdfjs-worker.d.ts" />
import { useEffect, useRef, useState } from "react";
import { Cargando } from "./ui";

/** Páginas que se dibujan como máximo: un documento de arriendo cabe holgado y un PDF enorme no bloquea la vista. */
const MAX_PAGINAS = 10;

type PdfJs = typeof import("pdfjs-dist");

let pdfjs: Promise<PdfJs> | null = null;

/**
 * Carga pdf.js bajo demanda. El «worker» corre en el hilo principal: no necesita un archivo aparte ni una regla
 * `worker-src`, así funciona con cualquier empaquetador de la plataforma anfitriona y con la CSP de la consola.
 */
function cargarPdfJs(): Promise<PdfJs> {
  pdfjs ??= (async () => {
    const [modulo, worker] = await Promise.all([
      import("pdfjs-dist"),
      import("pdfjs-dist/build/pdf.worker.min.mjs"),
    ]);
    (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = {
      WorkerMessageHandler: worker.WorkerMessageHandler,
    };
    return modulo;
  })();
  pdfjs.catch(() => {
    pdfjs = null;
  });
  return pdfjs;
}

/**
 * Dibuja un PDF en lienzos con pdf.js, sin depender del visor del navegador (que no existe en Chrome para
 * Android ni en un navegador sin cabeza). Si pdf.js no carga, `alFallar` pasa al visor del navegador.
 */
export function PaginasPdf({
  datos,
  nombre,
  alFallar,
}: {
  readonly datos: Blob;
  readonly nombre: string;
  readonly alFallar: () => void;
}) {
  const contenedor = useRef<HTMLDivElement>(null);
  const [paginas, setPaginas] = useState<{ dibujadas: number; total: number } | null>(null);

  useEffect(() => {
    let cancelado = false;
    let documento: { destroy(): Promise<void> } | null = null;
    (async () => {
      const { getDocument } = await cargarPdfJs();
      const tarea = getDocument({ data: new Uint8Array(await datos.arrayBuffer()), isEvalSupported: false });
      const pdf = await tarea.promise;
      documento = pdf;
      const total = Math.min(pdf.numPages, MAX_PAGINAS);
      const destino = contenedor.current;
      if (cancelado || !destino) return;
      destino.replaceChildren();
      const ancho = destino.clientWidth || 800;
      const escalaPantalla = globalThis.devicePixelRatio || 1;
      for (let n = 1; n <= total && !cancelado; n++) {
        const pagina = await pdf.getPage(n);
        const base = pagina.getViewport({ scale: 1 });
        const vista = pagina.getViewport({ scale: (ancho / base.width) * escalaPantalla });
        const lienzo = document.createElement("canvas");
        lienzo.width = Math.floor(vista.width);
        lienzo.height = Math.floor(vista.height);
        lienzo.style.width = "100%";
        lienzo.className = "block bg-white shadow-sm";
        lienzo.setAttribute("role", "img");
        lienzo.setAttribute("aria-label", `${nombre}, página ${n} de ${pdf.numPages}`);
        destino.append(lienzo);
        const contexto = lienzo.getContext("2d");
        if (!contexto) throw new Error("El navegador no dibuja en canvas");
        await pagina.render({ canvasContext: contexto, viewport: vista }).promise;
        if (!cancelado) setPaginas({ dibujadas: n, total: pdf.numPages });
      }
    })().catch(() => {
      if (!cancelado) alFallar();
    });
    return () => {
      cancelado = true;
      void documento?.destroy();
    };
  }, [datos, nombre, alFallar]);

  return (
    <div className="space-y-3 p-3">
      {!paginas && <Cargando texto="Dibujando el PDF…" />}
      <div ref={contenedor} className="space-y-3" />
      {paginas && paginas.total > MAX_PAGINAS && (
        <p className="text-center text-xs text-slate-500">
          Se muestran las primeras {MAX_PAGINAS} de {paginas.total} páginas; descargue el archivo para ver el
          resto.
        </p>
      )}
    </div>
  );
}
