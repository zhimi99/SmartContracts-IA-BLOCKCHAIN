import type { TipoDocumento } from "@gobernanza/sdk";
import { Download, Eye, Lock } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useArchivoDocumento } from "../datos/consultas";
import { TIPOS_DOCUMENTO } from "../formato";
import { PaginasPdf } from "./PaginasPdf";
import { AvisoError, Boton, Cargando, Dialogo } from "./ui";

/**
 * Visor del archivo original de un documento (ADR 0029), para que el administrador o el dueño del inmueble lo
 * revisen antes de decidir. El archivo llega por la API con el token de quien consulta y se muestra desde una URL
 * `blob:` local, que se libera al cerrar.
 */
export function VistaArchivo({
  documentoId,
  tipo,
  alto = "h-[60vh]",
}: {
  readonly documentoId: string;
  readonly tipo: TipoDocumento;
  readonly alto?: string;
}) {
  const archivo = useArchivoDocumento(documentoId);
  const [url, setUrl] = useState<string | null>(null);
  // Sin pdf.js (no cargó o el PDF está dañado), el PDF se abre con el visor del navegador.
  const [visorNativo, setVisorNativo] = useState(false);
  const usarVisorNativo = useCallback(() => setVisorNativo(true), []);
  useEffect(() => {
    if (!archivo.data) return;
    const enlace = URL.createObjectURL(archivo.data);
    setUrl(enlace);
    return () => {
      URL.revokeObjectURL(enlace);
      setUrl(null);
    };
  }, [archivo.data]);

  if (archivo.isPending) return <Cargando texto="Descifrando el documento…" />;
  if (archivo.error) return <AvisoError error={archivo.error} />;
  if (!url) return null;
  const nombre = TIPOS_DOCUMENTO[tipo];
  const esImagen = archivo.data.type.startsWith("image/");
  return (
    <div className="space-y-2">
      <div className={`overflow-auto rounded-lg border border-slate-200 bg-slate-100 ${alto}`}>
        {esImagen ? (
          <img src={url} alt={`Archivo: ${nombre}`} className="size-full object-contain" />
        ) : visorNativo ? (
          <iframe src={url} title={`Archivo: ${nombre}`} className="size-full" />
        ) : (
          <PaginasPdf datos={archivo.data} nombre={nombre} alFallar={usarVisorNativo} />
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span className="inline-flex items-center gap-1">
          <Lock className="size-3.5" aria-hidden /> Se descifró para usted; la consulta queda en la bitácora.
        </span>
        <a
          href={url}
          download={`${tipo.toLowerCase()}${esImagen ? "" : ".pdf"}`}
          className="inline-flex items-center gap-1 font-medium text-sky-700 hover:underline"
        >
          <Download className="size-3.5" aria-hidden /> Descargar
        </a>
      </div>
    </div>
  );
}

/** Botón «Ver documento» que abre el archivo en un diálogo amplio. */
export function BotonVerDocumento({
  documentoId,
  tipo,
  tamano = "sm",
}: {
  readonly documentoId: string;
  readonly tipo: TipoDocumento;
  readonly tamano?: "sm" | "md";
}) {
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <Boton
        tamano={tamano}
        variante="fantasma"
        icono={<Eye className="size-3.5" />}
        onClick={() => setAbierto(true)}
        aria-label={`Ver documento: ${TIPOS_DOCUMENTO[tipo]}`}
      >
        Ver documento
      </Boton>
      <Dialogo
        abierto={abierto}
        alCerrar={() => setAbierto(false)}
        titulo={TIPOS_DOCUMENTO[tipo]}
        descripcion="Archivo original que subió la parte. Compárelo con los datos declarados y con el resultado de la IA."
        ancho="amplio"
      >
        {abierto && <VistaArchivo documentoId={documentoId} tipo={tipo} />}
      </Dialogo>
    </>
  );
}
