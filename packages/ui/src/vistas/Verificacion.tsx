import { BadgeCheck, ScanSearch, ShieldX } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { AvisoError, Boton, Campo, Cargando, Dato, Hash, Tarjeta } from "../componentes/ui";
import { HUELLA, useVerificacion } from "../datos/consultas";
import { formatearFechaHora, TIPOS_DOCUMENTO } from "../formato";
import { useRutas } from "../rutas";

/**
 * Verificación pública por huella con sal (`GET /v1/verificar/{hash}`, sin autenticación). Responde lo mismo para
 * un documento inexistente que para uno no atestado, así que no revela si existe.
 */
export function Verificacion({ huella: inicial }: { readonly huella?: string }) {
  const params = useParams();
  const navegar = useNavigate();
  const rutas = useRutas();
  const desdeRuta = inicial ?? params.huella ?? "";
  const [texto, setTexto] = useState(desdeRuta);
  useEffect(() => setTexto(desdeRuta), [desdeRuta]);
  const consulta = useVerificacion(desdeRuta);
  const valida = HUELLA.test(texto.trim());

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    if (valida) navegar(rutas.verificar(texto.trim()));
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Verificación pública</h1>
        <p className="mt-1 text-sm text-slate-500">
          Compruebe que un documento está atestado en la red Besu con la huella del QR impresa en el contrato.
        </p>
      </div>
      <Tarjeta>
        <form onSubmit={enviar} className="flex flex-wrap items-end gap-3">
          <div className="min-w-64 flex-1">
            <Campo etiqueta="Huella con sal" ayuda="0x seguido de 64 caracteres hexadecimales.">
              {(p) => (
                <input
                  {...p}
                  value={texto}
                  onChange={(e) => setTexto(e.target.value)}
                  className={`${p.className} font-mono`}
                  placeholder="0x…"
                  spellCheck={false}
                />
              )}
            </Campo>
          </div>
          <Boton type="submit" disabled={!valida} icono={<ScanSearch className="size-4" />}>
            Verificar
          </Boton>
        </form>
      </Tarjeta>
      {desdeRuta && !HUELLA.test(desdeRuta) && (
        <AvisoError error={new Error("La huella no tiene el formato esperado.")} />
      )}
      {consulta.isFetching && !consulta.data && <Cargando texto="Consultando la cadena…" />}
      <AvisoError error={consulta.error} />
      {consulta.data &&
        (consulta.data.valido ? (
          <Tarjeta className="border-emerald-200 bg-emerald-50/40">
            <div className="flex items-start gap-3">
              <BadgeCheck className="size-8 shrink-0 text-emerald-600" />
              <div className="min-w-0 flex-1 space-y-3">
                <div>
                  <p className="text-lg font-semibold text-emerald-900">Documento auténtico</p>
                  <p className="text-sm text-emerald-800">
                    La atestación existe en EAS y no ha sido revocada.
                  </p>
                </div>
                <dl className="grid gap-3 sm:grid-cols-2">
                  {consulta.data.tipo && <Dato etiqueta="Tipo">{TIPOS_DOCUMENTO[consulta.data.tipo]}</Dato>}
                  <Dato etiqueta="Atestado">{formatearFechaHora(consulta.data.atestadoEn)}</Dato>
                  {consulta.data.easUid && (
                    <Dato etiqueta="Atestación EAS">
                      <Hash valor={consulta.data.easUid} />
                    </Dato>
                  )}
                </dl>
              </div>
            </div>
          </Tarjeta>
        ) : (
          <Tarjeta className="border-rose-200 bg-rose-50/40">
            <div className="flex items-start gap-3">
              <ShieldX className="size-8 shrink-0 text-rose-600" />
              <div>
                <p className="text-lg font-semibold text-rose-900">
                  {consulta.data.revocado ? "Atestación revocada" : "Sin atestación válida"}
                </p>
                <p className="text-sm text-rose-800">
                  {consulta.data.revocado
                    ? "El documento fue atestado, pero un administrador revocó la atestación."
                    : "No hay un documento atestado con esta huella."}
                </p>
              </div>
            </div>
          </Tarjeta>
        ))}
    </div>
  );
}
