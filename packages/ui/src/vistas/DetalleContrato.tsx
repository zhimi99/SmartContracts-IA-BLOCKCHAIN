import type { Contrato, MotivoTerminacion, Pago, RolParte, SolicitudContrato } from "@gobernanza/sdk";
import {
  ArrowLeft,
  Ban,
  Banknote,
  Blocks,
  CalendarDays,
  Gavel,
  History,
  Landmark,
  PenLine,
  Wallet,
} from "lucide-react";
import { type FormEvent, useState } from "react";
import { Link, useParams } from "react-router";
import { EstadoContratoInsignia, EstadoPagoInsignia } from "../componentes/estados";
import { LineaContrato } from "../componentes/LineaContrato";
import {
  AvisoError,
  Boton,
  Campo,
  Cargando,
  Dato,
  Dialogo,
  EnlaceExplorador,
  Hash,
  Insignia,
  Tarjeta,
} from "../componentes/ui";
import { useGobernanza } from "../contexto";
import {
  contratoEnCurso,
  useActivarContrato,
  useContrato,
  useDecidirSolicitud,
  useExpediente,
  useFirmarContrato,
  usePagos,
  useRegistrarPago,
  useRegistrarPagoMulta,
  useTerminarContrato,
} from "../datos/consultas";
import {
  esMonto,
  formatearDinero,
  formatearFecha,
  formatearFechaHora,
  hoy,
  MOTIVOS_TERMINACION,
  ROLES_PARTE,
  TIPOS_SOLICITUD,
} from "../formato";
import { useRutas } from "../rutas";

/**
 * Contrato de arriendo: estado on-chain, firmas, activación, terminación y solicitudes. Pagos, multas y deuda solo
 * con el módulo de pagos (ADR 0030); sin él, la cadena es el registro del contrato aprobado.
 */
export function DetalleContrato({ contratoId }: { readonly contratoId?: string }) {
  const params = useParams();
  const id = contratoId ?? params.contratoId ?? "";
  const consulta = useContrato(id);
  const rutas = useRutas();
  if (consulta.isPending) return <Cargando texto="Cargando contrato…" />;
  if (consulta.error) return <AvisoError error={consulta.error} />;
  const contrato = consulta.data;
  return (
    <div className="space-y-6">
      <Link
        to={rutas.expediente(contrato.expedienteId)}
        className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"
      >
        <ArrowLeft className="size-4" /> Expediente
      </Link>
      <ContenidoContrato contrato={contrato} />
    </div>
  );
}

function ContenidoContrato({ contrato }: { readonly contrato: Contrato }) {
  const { usuario } = useGobernanza();
  const rutas = useRutas();
  const expediente = useExpediente(contrato.expedienteId, { seguir: false });
  const miRol: RolParte | undefined = expediente.data?.partes.find(
    (p) => p.externalUserId === usuario.id,
  )?.rol;
  const enCurso = contratoEnCurso(contrato);
  const vigente = contrato.estado === "ACTIVO" || contrato.estado === "EN_MORA";
  const conPagos = contrato.pagosHabilitados === true;
  const pagos = usePagos(
    contrato.id,
    conPagos && contrato.estado !== "BORRADOR" && contrato.estado !== "VALIDADO",
  );

  return (
    <>
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">Contrato de arriendo</p>
            <h1 className="mt-1 flex flex-wrap items-center gap-2 text-xl font-semibold text-slate-900">
              {formatearDinero(contrato.canonMensual)} al mes
              <EstadoContratoInsignia estado={contrato.estado} enCurso={enCurso} />
            </h1>
            <div className="mt-2">
              <Hash valor={contrato.id} />
            </div>
          </div>
          <Link
            to={rutas.auditoria(`contrato:${contrato.id}`)}
            className="inline-flex items-center gap-1 text-sm font-medium text-sky-700 hover:underline"
          >
            <History className="size-4" /> Bitácora del contrato
          </Link>
        </div>
        <div className="mt-5">
          <LineaContrato estado={contrato.estado} pagosHabilitados={conPagos} />
        </div>
        {contrato.motivoRechazo && (
          <p className="mt-4 rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-800">
            El oráculo rechazó el registro on-chain: {contrato.motivoRechazo}
          </p>
        )}
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Acciones contrato={contrato} miRol={miRol} />
          {contrato.solicitudesPendientes && contrato.solicitudesPendientes.length > 0 && (
            <Solicitudes contrato={contrato} />
          )}
          {(vigente || contrato.estado === "TERMINADO" || contrato.estado === "FIRMADO") &&
            (conPagos ? (
              <Pagos
                contrato={contrato}
                pagos={pagos.data?.items ?? []}
                cargando={pagos.isPending}
                error={pagos.error}
              />
            ) : (
              <Calendario contrato={contrato} />
            ))}
        </div>
        <div className="space-y-6">
          <Terminos contrato={contrato} />
          <OnChain contrato={contrato} />
          <Firmas contrato={contrato} />
        </div>
      </div>
    </>
  );
}

function Terminos({ contrato }: { readonly contrato: Contrato }) {
  return (
    <Tarjeta titulo="Términos" icono={<CalendarDays className="size-5" />}>
      <dl className="grid grid-cols-2 gap-4">
        <Dato etiqueta="Canon mensual">{formatearDinero(contrato.canonMensual)}</Dato>
        <Dato etiqueta="Depósito">{formatearDinero(contrato.deposito)}</Dato>
        <Dato etiqueta="Inicio">{formatearFecha(contrato.inicio)}</Dato>
        <Dato etiqueta="Fin">{formatearFecha(contrato.fin)}</Dato>
        <Dato etiqueta="Día de pago">{contrato.diaDePago ?? "—"}</Dato>
        <Dato etiqueta="Política">v{contrato.politicaVersion ?? "—"}</Dato>
      </dl>
    </Tarjeta>
  );
}

function OnChain({ contrato }: { readonly contrato: Contrato }) {
  const { onChain } = contrato;
  return (
    <Tarjeta
      titulo="En la cadena"
      icono={<Blocks className="size-5" />}
      descripcion="Hyperledger Besu (QBFT)"
    >
      {!onChain ? (
        <p className="text-sm text-slate-500">
          {contratoEnCurso(contrato)
            ? "El oráculo está registrando el arriendo en el LeaseManager…"
            : "El arriendo todavía no está registrado on-chain."}
        </p>
      ) : (
        <dl className="space-y-3">
          <Dato etiqueta="Arriendo (token ERC-721)">#{onChain.tokenId ?? "—"}</Dato>
          {onChain.leaseAddress && (
            <Dato etiqueta="LeaseManager">
              <EnlaceExplorador tipo="address" valor={onChain.leaseAddress} />
            </Dato>
          )}
          {onChain.txHash && (
            <Dato etiqueta="Registro">
              <EnlaceExplorador tipo="tx" valor={onChain.txHash} url={onChain.explorerUrl} />
            </Dato>
          )}
          {contrato.pagosHabilitados ? (
            <div className="grid grid-cols-2 gap-3">
              <Dato etiqueta="Períodos pagados">{onChain.periodosPagados ?? 0}</Dato>
              <Dato
                etiqueta={
                  contrato.estado === "TERMINADO" ? "Saldo que el depósito no cubrió" : "Deuda por multas"
                }
              >
                <span className={Number(onChain.deuda?.monto ?? 0) > 0 ? "font-medium text-rose-700" : ""}>
                  {formatearDinero(onChain.deuda ?? { monto: "0", moneda: "USD" })}
                </span>
              </Dato>
            </div>
          ) : (
            <Dato etiqueta="Uso de la cadena">
              Registro inmutable del contrato aprobado. Sin pagos ni custodia de depósito.
            </Dato>
          )}
        </dl>
      )}
    </Tarjeta>
  );
}

function Firmas({ contrato }: { readonly contrato: Contrato }) {
  const firmantes: RolParte[] = ["ARRENDADOR", "ARRENDATARIO"];
  return (
    <Tarjeta titulo="Firmas EIP-712" icono={<PenLine className="size-5" />}>
      <ul className="space-y-2">
        {firmantes.map((rol) => {
          const firma = contrato.firmas?.find((f) => f.rol === rol);
          return (
            <li
              key={rol}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2"
            >
              <span className="text-sm font-medium text-slate-800">{ROLES_PARTE[rol]}</span>
              {firma ? (
                <span className="flex flex-wrap items-center gap-2">
                  <Insignia tono="exito">Firmó {formatearFechaHora(firma.firmadoEn)}</Insignia>
                  {firma.txHash && <EnlaceExplorador tipo="tx" valor={firma.txHash} />}
                </span>
              ) : (
                <Insignia>Pendiente</Insignia>
              )}
            </li>
          );
        })}
      </ul>
    </Tarjeta>
  );
}

/** Acciones que corresponden al estado del contrato y al rol de quien mira; la API vuelve a autorizarlas. */
function Acciones({
  contrato,
  miRol,
}: {
  readonly contrato: Contrato;
  readonly miRol: RolParte | undefined;
}) {
  const { usuario } = useGobernanza();
  const esAdmin = usuario.rol === "ADMIN";
  const firmar = useFirmarContrato(contrato.id);
  const [acepta, setAcepta] = useState(false);
  const [dialogo, setDialogo] = useState<"activar" | "pago" | "multa" | "terminar" | null>(null);
  const yaFirme = !!miRol && !!contrato.firmas?.some((f) => f.rol === miRol);
  const puedoFirmar =
    contrato.estado === "VALIDADO" && (miRol === "ARRENDADOR" || miRol === "ARRENDATARIO") && !yaFirme;
  const vigente = contrato.estado === "ACTIVO" || contrato.estado === "EN_MORA";
  const conPagos = contrato.pagosHabilitados === true;
  const deuda = Number(contrato.onChain?.deuda?.monto ?? 0);
  const puedoPagar = conPagos && vigente && (esAdmin || miRol === "ARRENDATARIO");
  const puedoTerminar = vigente && (esAdmin || miRol === "ARRENDADOR" || miRol === "ARRENDATARIO");

  const nada = !puedoFirmar && !(esAdmin && contrato.estado === "FIRMADO") && !puedoPagar && !puedoTerminar;

  return (
    <Tarjeta titulo="Acciones" icono={<Gavel className="size-5" />}>
      {puedoFirmar && (
        <div className="space-y-3 rounded-lg bg-sky-50 p-4">
          <p className="text-sm text-slate-700">
            Su cuenta custodiada firmará los términos con EIP-712 (LeaseSignature) y el oráculo registrará la
            firma on-chain.
          </p>
          <label className="flex items-center gap-2 text-sm text-slate-800">
            <input
              type="checkbox"
              checked={acepta}
              onChange={(e) => setAcepta(e.target.checked)}
              className="size-4"
            />
            Acepto los términos del contrato
          </label>
          <AvisoError error={firmar.error} />
          <Boton
            disabled={!acepta}
            cargando={firmar.isPending}
            icono={<PenLine className="size-4" />}
            onClick={() => firmar.mutate(undefined)}
          >
            Firmar contrato
          </Boton>
        </div>
      )}
      {contrato.estado === "VALIDADO" && yaFirme && (
        <p className="text-sm text-slate-600">Ya firmó. Falta la firma de la otra parte.</p>
      )}
      {contrato.estado === "FIRMADO" && !esAdmin && (
        <p className="text-sm text-slate-600">
          Firmado por ambas partes. Falta que el administrador confirme{" "}
          {conPagos ? "el depósito" : "la entrada en vigencia"} para activar el arriendo.
        </p>
      )}
      {esAdmin && contrato.estado === "FIRMADO" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-indigo-50 p-4">
          <p className="text-sm text-slate-700">
            {conPagos
              ? "Confirme que recibió el depósito para activar el arriendo."
              : "Confirme la entrada en vigencia del contrato para activar el arriendo on-chain."}
          </p>
          <Boton icono={<Landmark className="size-4" />} onClick={() => setDialogo("activar")}>
            {conPagos ? "Confirmar depósito y activar" : "Confirmar y activar"}
          </Boton>
        </div>
      )}
      {(puedoPagar || puedoTerminar) && (
        <div className="flex flex-wrap gap-2">
          {puedoPagar && (
            <Boton icono={<Banknote className="size-4" />} onClick={() => setDialogo("pago")}>
              {esAdmin ? "Registrar pago" : "Informar pago"}
            </Boton>
          )}
          {puedoPagar && deuda > 0 && (
            <Boton
              variante="secundario"
              icono={<Wallet className="size-4" />}
              onClick={() => setDialogo("multa")}
            >
              Pagar multas
            </Boton>
          )}
          {puedoTerminar && (
            <Boton
              variante="secundario"
              icono={<Ban className="size-4" />}
              onClick={() => setDialogo("terminar")}
            >
              {esAdmin ? "Terminar contrato" : "Solicitar terminación"}
            </Boton>
          )}
        </div>
      )}
      {!esAdmin && (puedoPagar || puedoTerminar) && (
        <p className="mt-3 text-xs text-slate-500">
          Lo que informa una parte queda pendiente hasta que un administrador lo apruebe con su firma (ADR
          0019).
        </p>
      )}
      {nada && !(contrato.estado === "VALIDADO" && yaFirme) && contrato.estado !== "FIRMADO" && (
        <p className="text-sm text-slate-500">No hay acciones disponibles para su rol en este estado.</p>
      )}
      {dialogo === "activar" && (
        <DialogoActivar contratoId={contrato.id} conPagos={conPagos} alCerrar={() => setDialogo(null)} />
      )}
      {dialogo === "pago" && <DialogoPago contrato={contrato} alCerrar={() => setDialogo(null)} />}
      {dialogo === "multa" && <DialogoMulta contrato={contrato} alCerrar={() => setDialogo(null)} />}
      {dialogo === "terminar" && <DialogoTerminar contrato={contrato} alCerrar={() => setDialogo(null)} />}
    </Tarjeta>
  );
}

function DialogoActivar({
  contratoId,
  conPagos,
  alCerrar,
}: {
  readonly contratoId: string;
  readonly conPagos: boolean;
  readonly alCerrar: () => void;
}) {
  const activar = useActivarContrato(contratoId);
  const [fecha, setFecha] = useState(hoy());
  const [referencia, setReferencia] = useState("");
  return (
    <Dialogo
      abierto
      alCerrar={alCerrar}
      titulo={conPagos ? "Confirmar el depósito" : "Confirmar la entrada en vigencia"}
      descripcion={
        conPagos
          ? "La confirmación se firma con EIP-712 (DecisionArriendo) y el oráculo deja el depósito en custodia como token de garantía."
          : "La confirmación se firma con EIP-712 (DecisionArriendo) y el oráculo activa el arriendo on-chain. No se registra ni custodia dinero."
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          activar.mutate(
            { fechaRecepcion: fecha, referenciaExterna: referencia.trim() },
            { onSuccess: alCerrar },
          );
        }}
      >
        <Campo etiqueta={conPagos ? "Fecha de recepción" : "Fecha de entrada en vigencia"}>
          {(p) => (
            <input {...p} type="date" max={hoy()} value={fecha} onChange={(e) => setFecha(e.target.value)} />
          )}
        </Campo>
        <Campo
          etiqueta={
            conPagos ? "Referencia de la transferencia o del recibo" : "Referencia del acta o de la entrega"
          }
          ayuda="Sin datos personales: on-chain viaja solo su hash."
        >
          {(p) => (
            <input
              {...p}
              required
              minLength={3}
              maxLength={200}
              value={referencia}
              onChange={(e) => setReferencia(e.target.value)}
            />
          )}
        </Campo>
        <AvisoError error={activar.error} />
        <div className="flex justify-end gap-2">
          <Boton variante="secundario" onClick={alCerrar}>
            Cancelar
          </Boton>
          <Boton type="submit" cargando={activar.isPending} disabled={referencia.trim().length < 3}>
            Activar arriendo
          </Boton>
        </div>
      </form>
    </Dialogo>
  );
}

/** El siguiente período sin pago registrado ni en curso, en el orden del calendario. */
function siguientePeriodo(contrato: Contrato, pagos: readonly Pago[]): string | undefined {
  const ocupados = new Set(pagos.filter((p) => p.estado !== "RECHAZADO").map((p) => p.periodo));
  return contrato.calendario?.find((v) => !ocupados.has(v.periodo))?.periodo;
}

function DialogoPago({ contrato, alCerrar }: { readonly contrato: Contrato; readonly alCerrar: () => void }) {
  const pagos = usePagos(contrato.id);
  const registrar = useRegistrarPago(contrato.id);
  const sugerido = siguientePeriodo(contrato, pagos.data?.items ?? []);
  const [periodo, setPeriodo] = useState<string>("");
  const [fecha, setFecha] = useState(hoy());
  const [referencia, setReferencia] = useState("");
  const elegido = periodo || sugerido || "";
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    registrar.mutate(
      {
        periodo: elegido,
        monto: contrato.canonMensual,
        fechaPago: fecha,
        ...(referencia.trim() ? { referenciaExterna: referencia.trim() } : {}),
      },
      { onSuccess: alCerrar },
    );
  };
  return (
    <Dialogo
      abierto
      alCerrar={alCerrar}
      titulo="Pago mensual"
      descripcion={`El monto es el canon completo (${formatearDinero(contrato.canonMensual)}). La multa por mora se calcula on-chain.`}
    >
      <form className="space-y-4" onSubmit={enviar}>
        <Campo etiqueta="Período" ayuda="Los períodos se registran en orden.">
          {(p) => (
            <select {...p} value={elegido} onChange={(e) => setPeriodo(e.target.value)}>
              {(contrato.calendario ?? []).map((v) => (
                <option key={v.periodo} value={v.periodo}>
                  {v.periodo} · vence {formatearFecha(v.vence)}
                </option>
              ))}
            </select>
          )}
        </Campo>
        <Campo etiqueta="Fecha de pago">
          {(p) => (
            <input {...p} type="date" max={hoy()} value={fecha} onChange={(e) => setFecha(e.target.value)} />
          )}
        </Campo>
        <Campo etiqueta="Referencia (opcional)" ayuda="Sin datos personales: on-chain viaja solo su hash.">
          {(p) => (
            <input
              {...p}
              maxLength={200}
              value={referencia}
              onChange={(e) => setReferencia(e.target.value)}
            />
          )}
        </Campo>
        <AvisoError error={registrar.error} />
        <div className="flex justify-end gap-2">
          <Boton variante="secundario" onClick={alCerrar}>
            Cancelar
          </Boton>
          <Boton type="submit" cargando={registrar.isPending} disabled={!elegido}>
            Registrar pago
          </Boton>
        </div>
      </form>
    </Dialogo>
  );
}

function DialogoMulta({
  contrato,
  alCerrar,
}: {
  readonly contrato: Contrato;
  readonly alCerrar: () => void;
}) {
  const pagar = useRegistrarPagoMulta(contrato.id);
  const deuda = contrato.onChain?.deuda?.monto ?? "0";
  const [monto, setMonto] = useState(deuda);
  const [fecha, setFecha] = useState(hoy());
  return (
    <Dialogo
      abierto
      alCerrar={alCerrar}
      titulo="Pago de multas"
      descripcion={`Deuda vigente: ${formatearDinero({ monto: deuda, moneda: "USD" })}.`}
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          pagar.mutate(
            { monto: { monto: monto.trim(), moneda: "USD" }, fechaPago: fecha },
            { onSuccess: alCerrar },
          );
        }}
      >
        <Campo etiqueta="Monto (USD)" ayuda="No puede superar la deuda vigente.">
          {(p) => (
            <input {...p} inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} />
          )}
        </Campo>
        <Campo etiqueta="Fecha de pago">
          {(p) => (
            <input {...p} type="date" max={hoy()} value={fecha} onChange={(e) => setFecha(e.target.value)} />
          )}
        </Campo>
        <AvisoError error={pagar.error} />
        <div className="flex justify-end gap-2">
          <Boton variante="secundario" onClick={alCerrar}>
            Cancelar
          </Boton>
          <Boton
            type="submit"
            cargando={pagar.isPending}
            disabled={!esMonto(monto) || Number(monto) <= 0 || Number(monto) > Number(deuda)}
          >
            Registrar pago de multas
          </Boton>
        </div>
      </form>
    </Dialogo>
  );
}

function DialogoTerminar({
  contrato,
  alCerrar,
}: {
  readonly contrato: Contrato;
  readonly alCerrar: () => void;
}) {
  const terminar = useTerminarContrato(contrato.id);
  const [motivo, setMotivo] = useState<MotivoTerminacion>("MUTUO_ACUERDO");
  return (
    <Dialogo
      abierto
      alCerrar={alCerrar}
      titulo="Terminar el contrato"
      descripcion={
        contrato.pagosHabilitados
          ? "Del depósito se cobran el canon de los meses vencidos e impagos y las multas; el resto vuelve al arrendatario. Fin de plazo exige que haya llegado la fecha de fin."
          : "La cadena registra la terminación y su motivo. Fin de plazo exige que haya llegado la fecha de fin."
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          terminar.mutate(motivo, { onSuccess: alCerrar });
        }}
      >
        <Campo etiqueta="Motivo">
          {(p) => (
            <select {...p} value={motivo} onChange={(e) => setMotivo(e.target.value as MotivoTerminacion)}>
              {(Object.keys(MOTIVOS_TERMINACION) as MotivoTerminacion[]).map((m) => (
                <option key={m} value={m}>
                  {MOTIVOS_TERMINACION[m]}
                </option>
              ))}
            </select>
          )}
        </Campo>
        <AvisoError error={terminar.error} />
        <div className="flex justify-end gap-2">
          <Boton variante="secundario" onClick={alCerrar}>
            Cancelar
          </Boton>
          <Boton type="submit" variante="peligro" cargando={terminar.isPending}>
            Terminar
          </Boton>
        </div>
      </form>
    </Dialogo>
  );
}

function Solicitudes({ contrato }: { readonly contrato: Contrato }) {
  const { usuario } = useGobernanza();
  const [decidiendo, setDecidiendo] = useState<SolicitudContrato | null>(null);
  return (
    <Tarjeta
      titulo="Solicitudes pendientes"
      icono={<Gavel className="size-5" />}
      descripcion="Lo que pidieron las partes; un administrador lo aprueba con su firma EIP-712 o lo rechaza."
    >
      <ul className="divide-y divide-slate-100">
        {(contrato.solicitudesPendientes ?? []).map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div>
              <p className="text-sm font-medium text-slate-900">
                {TIPOS_SOLICITUD[s.tipo]}
                {s.periodo && <span className="font-normal text-slate-500"> · período {s.periodo}</span>}
              </p>
              <p className="text-xs text-slate-500">
                {s.monto && <>{formatearDinero(s.monto)} · </>}
                {s.motivo && <>{MOTIVOS_TERMINACION[s.motivo]} · </>}
                solicitada {formatearFechaHora(s.solicitadaEn)}
              </p>
            </div>
            {usuario.rol === "ADMIN" ? (
              <Boton tamano="sm" onClick={() => setDecidiendo(s)}>
                Decidir
              </Boton>
            ) : (
              <Insignia tono="aviso">Espera aprobación</Insignia>
            )}
          </li>
        ))}
      </ul>
      {decidiendo && (
        <DialogoSolicitud
          contratoId={contrato.id}
          solicitud={decidiendo}
          alCerrar={() => setDecidiendo(null)}
        />
      )}
    </Tarjeta>
  );
}

function DialogoSolicitud({
  contratoId,
  solicitud,
  alCerrar,
}: {
  readonly contratoId: string;
  readonly solicitud: SolicitudContrato;
  readonly alCerrar: () => void;
}) {
  const decidir = useDecidirSolicitud(contratoId);
  const [motivo, setMotivo] = useState("");
  const valido = motivo.trim().length >= 10;
  const resolver = (decision: "APROBADO" | "RECHAZADO") =>
    decidir.mutate({ solicitudId: solicitud.id, decision, motivo: motivo.trim() }, { onSuccess: alCerrar });
  return (
    <Dialogo
      abierto
      alCerrar={alCerrar}
      titulo={`Decidir: ${TIPOS_SOLICITUD[solicitud.tipo].toLowerCase()}`}
      descripcion="La aprobación se firma con EIP-712 (DecisionArriendo) atada a la operación y el oráculo la ejecuta on-chain. Un rechazo no llega a la cadena."
    >
      <form onSubmit={(e) => e.preventDefault()} className="space-y-4">
        <Campo etiqueta="Motivo" ayuda="De 10 a 1000 caracteres, sin datos personales.">
          {(p) => (
            <textarea
              {...p}
              rows={3}
              minLength={10}
              maxLength={1000}
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
            />
          )}
        </Campo>
        <AvisoError error={decidir.error} />
        <div className="flex justify-end gap-2">
          <Boton
            variante="peligro"
            disabled={!valido}
            cargando={decidir.isPending && decidir.variables?.decision === "RECHAZADO"}
            onClick={() => resolver("RECHAZADO")}
          >
            Rechazar
          </Boton>
          <Boton
            variante="exito"
            disabled={!valido}
            cargando={decidir.isPending && decidir.variables?.decision === "APROBADO"}
            onClick={() => resolver("APROBADO")}
          >
            Aprobar
          </Boton>
        </div>
      </form>
    </Dialogo>
  );
}

/** Vencimientos acordados, sin pagos: el módulo de pagos está apagado (ADR 0030). */
function Calendario({ contrato }: { readonly contrato: Contrato }) {
  return (
    <Tarjeta
      titulo="Calendario"
      icono={<CalendarDays className="size-5" />}
      descripcion="Vencimientos acordados y fijados on-chain al registrar el contrato. Los pagos se gestionan fuera del módulo (ADR 0030)."
    >
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {(contrato.calendario ?? []).map((v) => (
          <li key={v.periodo} className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
            <span className="font-medium text-slate-900">{v.periodo}</span>
            <span className="block text-xs text-slate-500">vence {formatearFecha(v.vence)}</span>
          </li>
        ))}
      </ul>
    </Tarjeta>
  );
}

function Pagos({
  contrato,
  pagos,
  cargando,
  error,
}: {
  readonly contrato: Contrato;
  readonly pagos: readonly Pago[];
  readonly cargando: boolean;
  readonly error: unknown;
}) {
  const porPeriodo = new Map<string, Pago[]>();
  for (const p of pagos) porPeriodo.set(p.periodo, [...(porPeriodo.get(p.periodo) ?? []), p]);
  return (
    <Tarjeta
      titulo="Calendario y pagos"
      icono={<Banknote className="size-5" />}
      descripcion="Vencimientos fijados on-chain al registrar el contrato (ADR 0016)."
    >
      <AvisoError error={error} />
      {cargando ? (
        <Cargando />
      ) : (
        <div className="-mx-5 overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs tracking-wide text-slate-500 uppercase">
                <th className="px-5 py-2 font-medium">Período</th>
                <th className="px-3 py-2 font-medium">Vence</th>
                <th className="px-3 py-2 font-medium">Pago</th>
                <th className="px-3 py-2 font-medium">Multa</th>
                <th className="px-5 py-2 font-medium">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(contrato.calendario ?? []).map((v) => {
                const intentos = porPeriodo.get(v.periodo) ?? [];
                const pago = intentos.find((p) => p.estado !== "RECHAZADO") ?? intentos.at(-1);
                return (
                  <tr key={v.periodo}>
                    <td className="px-5 py-2 font-medium whitespace-nowrap text-slate-900">{v.periodo}</td>
                    <td className="px-3 py-2 whitespace-nowrap text-slate-600">{formatearFecha(v.vence)}</td>
                    <td className="px-3 py-2 text-slate-600">
                      {pago ? (
                        <>
                          {formatearDinero(pago.monto)} · {formatearFecha(pago.fechaPago)}
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-3 py-2 text-slate-600">
                      {pago?.multa && Number(pago.multa.monto) > 0 ? (
                        <span className="text-rose-700">{formatearDinero(pago.multa)}</span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-5 py-2">
                      {pago ? (
                        <span className="flex flex-wrap items-center gap-2">
                          <EstadoPagoInsignia estado={pago.estado} />
                          {pago.txHash && <EnlaceExplorador tipo="tx" valor={pago.txHash} />}
                        </span>
                      ) : (
                        <span className="text-xs text-slate-400">Sin pago</span>
                      )}
                      {pago?.motivoRechazo && (
                        <p className="mt-1 text-xs text-rose-700">{pago.motivoRechazo}</p>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Tarjeta>
  );
}
