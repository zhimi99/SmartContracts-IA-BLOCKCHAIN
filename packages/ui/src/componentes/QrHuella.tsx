import { QrCode } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";
import { useRutas } from "../rutas";
import { Boton, Dialogo, Hash } from "./ui";

/**
 * QR de verificación pública: lleva a la página que consulta `GET /v1/verificar/{huella}`. La huella con sal no
 * revela el documento (ADR 0018), así que puede imprimirse en el contrato.
 */
export function QrHuella({ huella, origen }: { readonly huella: string; readonly origen?: string }) {
  const [abierto, setAbierto] = useState(false);
  const rutas = useRutas();
  const base = origen ?? (typeof window === "undefined" ? "" : window.location.origin);
  const url = `${base}${rutas.verificar(huella)}`;
  return (
    <>
      <Boton
        variante="fantasma"
        tamano="sm"
        icono={<QrCode className="size-3.5" />}
        onClick={() => setAbierto(true)}
      >
        QR
      </Boton>
      <Dialogo
        abierto={abierto}
        alCerrar={() => setAbierto(false)}
        titulo="QR de verificación pública"
        descripcion="Cualquiera puede comprobar con este QR que el documento está atestado on-chain, sin ver su contenido."
      >
        <div className="flex flex-col items-center gap-4">
          <div className="rounded-xl bg-white p-4 ring-1 ring-slate-200">
            <QRCodeSVG value={url} size={208} level="M" marginSize={0} title="QR de verificación" />
          </div>
          <div className="w-full space-y-1 text-center">
            <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">Huella con sal</p>
            <Hash valor={huella} completo />
          </div>
          <a href={url} className="text-sm font-medium text-sky-700 hover:underline">
            Abrir la verificación
          </a>
        </div>
      </Dialogo>
    </>
  );
}
