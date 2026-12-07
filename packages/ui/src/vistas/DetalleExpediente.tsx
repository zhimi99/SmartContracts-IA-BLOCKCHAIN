import type { Documento, Expediente, Parte, RolParte, TipoDocumento } from "@gobernanza/sdk";
import {
  ArrowLeft,
  BadgeCheck,
  BrainCircuit,
  FileText,
  Gavel,
  History,
  ScrollText,
  ShieldAlert,
  Upload,
  UserPlus,
  Users,
} from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { EstadoDocumentoInsignia, EstadoExpedienteInsignia } from "../componentes/estados";
import { QrHuella } from "../componentes/QrHuella";
import { ResultadoIa } from "../componentes/ResultadoIa";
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
  Vacio,
} from "../componentes/ui";
import { BotonVerDocumento, VistaArchivo } from "../componentes/VisorDocumento";
import { useGobernanza } from "../contexto";
import {
  useAgregarParte,
  useDecidirRevision,
  useExpediente,
  useGenerarContrato,
  useRevocarAtestacion,
  useSubirDocumento,
  useValidacion,
} from "../datos/consultas";
import { esMonto, formatearFechaHora, hoy, ROLES_PARTE, TIPOS_DOCUMENTO } from "../formato";
import { useRutas } from "../rutas";
import type { EntradaDirectorio } from "../tipos";

const TIPOS = Object.keys(TIPOS_DOCUMENTO) as TipoDocumento[];
const TAMANO_MAXIMO = 15 * 1024 * 1024;

/** Expediente con sus partes, documentos validados con IA, atestaciones EAS y el acceso al contrato. */
export function DetalleExpediente({ expedienteId }: { readonly expedienteId?: string }) {
  const params = useParams();
  const id = expedienteId ?? params.expedienteId ?? "";
  const consulta = useExpediente(id);
  const rutas = useRutas();

  if (consulta.isPending) return <Cargando texto="Cargando expediente…" />;
  if (consulta.error) return <AvisoError error={consulta.error} />;
  const expediente = consulta.data;

  return (
    <div className="space-y-6">
      <Link
        to={rutas.bandeja}
        className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"
      >
        <ArrowLeft className="size-4" /> Expedientes
      </Link>
      <Encabezado expediente={expediente} />
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Documentos expediente={expediente} />
        </div>
        <div className="space-y-6">
          <Partes expediente={expediente} />
          <SeccionContrato expediente={expediente} />
        </div>
      </div>
    </div>
  );
}

function Encabezado({ expediente }: { readonly expediente: Expediente }) {
  const rutas = useRutas();
  const atestados = expediente.documentos.filter((d) => d.estado === "ATESTADO").length;
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">Expediente</p>
          <h1 className="mt-1 flex flex-wrap items-center gap-2 text-xl font-semibold text-slate-900">
            {expediente.externalPropertyId}
            <EstadoExpedienteInsignia estado={expediente.estado} />
          </h1>
          <div className="mt-2">
            <Hash valor={expediente.id} />
          </div>
        </div>
        <Link
          to={rutas.auditoria(`expediente:${expediente.id}`)}
          className="inline-flex items-center gap-1 text-sm font-medium text-sky-700 hover:underline"
        >
          <History className="size-4" /> Bitácora del expediente
        </Link>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Dato etiqueta="Política">v{expediente.policyVersion ?? 1}</Dato>
        <Dato etiqueta="Partes">{expediente.partes.length}</Dato>
        <Dato etiqueta="Documentos">{expediente.documentos.length}</Dato>
        <Dato etiqueta="Atestados on-chain">{atestados}</Dato>
      </dl>
    </div>
  );
}

// --- Partes ---------------------------------------------------------------------------------------------------

function Partes({ expediente }: { readonly expediente: Expediente }) {
  const { usuario } = useGobernanza();
  const [invitando, setInvitando] = useState(false);
  const soyArrendador = expediente.partes.some(
    (p) => p.externalUserId === usuario.id && p.rol === "ARRENDADOR",
  );
  const puedeInvitar =
    (usuario.rol === "ADMIN" || soyArrendador) &&
    ["ABIERTO", "EN_VALIDACION", "APROBADO"].includes(expediente.estado);
  return (
    <Tarjeta
      titulo="Partes"
      icono={<Users className="size-5" />}
      descripcion="Cada parte firma con su cuenta custodiada (ADR 0018)."
      acciones={
        puedeInvitar && (
          <Boton
            tamano="sm"
            variante="secundario"
            icono={<UserPlus className="size-3.5" />}
            onClick={() => setInvitando(true)}
          >
            Invitar
          </Boton>
        )
      }
    >
      {expediente.partes.length === 0 ? (
        <p className="text-sm text-slate-500">Todavía no hay partes.</p>
      ) : (
        <ul className="space-y-3">
          {expediente.partes.map((parte) => (
            <li key={parte.id} className="rounded-lg bg-slate-50 px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-slate-900">{ROLES_PARTE[parte.rol]}</span>
                {parte.externalUserId === usuario.id && <Insignia tono="info">Usted</Insignia>}
              </div>
              <dl className="mt-1 space-y-1 text-xs text-slate-500">
                <div className="flex items-center gap-2">
                  <dt>Usuario</dt>
                  <dd>
                    <Hash valor={parte.externalUserId} />
                  </dd>
                </div>
                {parte.direccion && (
                  <div className="flex items-center gap-2">
                    <dt>Cuenta</dt>
                    <dd>
                      <EnlaceExplorador tipo="address" valor={parte.direccion} />
                    </dd>
                  </div>
                )}
              </dl>
            </li>
          ))}
        </ul>
      )}
      <DialogoInvitar expediente={expediente} abierto={invitando} alCerrar={() => setInvitando(false)} />
    </Tarjeta>
  );
}

function DialogoInvitar({
  expediente,
  abierto,
  alCerrar,
}: {
  readonly expediente: Expediente;
  readonly abierto: boolean;
  readonly alCerrar: () => void;
}) {
  const { directorio } = useGobernanza();
  const agregar = useAgregarParte(expediente.id);
  const yaHay = (rol: RolParte) => expediente.partes.some((p) => p.rol === rol);
  const roles = (["ARRENDATARIO", "GARANTE", "ARRENDADOR"] as RolParte[]).filter(
    (r) => r === "GARANTE" || !yaHay(r),
  );
  const [rol, setRol] = useState<RolParte>(roles[0] ?? "GARANTE");
  const [usuarioId, setUsuarioId] = useState("");
  const [nombre, setNombre] = useState("");
  const [identificacion, setIdentificacion] = useState("");
  const [opciones, setOpciones] = useState<readonly EntradaDirectorio[]>([]);

  useEffect(() => {
    if (!abierto || !directorio) return;
    let vigente = true;
    void directorio("").then((r) => {
      if (vigente) setOpciones(r.filter((o) => !expediente.partes.some((p) => p.externalUserId === o.id)));
    });
    return () => {
      vigente = false;
    };
  }, [abierto, directorio, expediente.partes]);

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    agregar.mutate(
      {
        externalUserId: usuarioId.trim(),
        rol,
        ...(nombre.trim() ? { nombreDeclarado: nombre.trim() } : {}),
        ...(identificacion.trim() ? { identificacionDeclarada: identificacion.trim() } : {}),
      },
      {
        onSuccess: () => {
          setUsuarioId("");
          setNombre("");
          setIdentificacion("");
          alCerrar();
        },
      },
    );
  };

  return (
    <Dialogo
      abierto={abierto}
      alCerrar={alCerrar}
      titulo="Invitar una parte"
      descripcion="El nombre y la identificación declarados se guardan cifrados: el motor IA los compara con los documentos y nunca llegan a la cadena (ADR 0005)."
    >
      <form onSubmit={enviar} className="space-y-4">
        <Campo etiqueta="Rol">
          {(p) => (
            <select {...p} value={rol} onChange={(e) => setRol(e.target.value as RolParte)}>
              {roles.map((r) => (
                <option key={r} value={r}>
                  {ROLES_PARTE[r]}
                </option>
              ))}
            </select>
          )}
        </Campo>
        {opciones.length > 0 && (
          <Campo etiqueta="Usuario de la plataforma">
            {(p) => (
              <select
                {...p}
                value={opciones.some((o) => o.id === usuarioId) ? usuarioId : ""}
                onChange={(e) => {
                  const elegido = opciones.find((o) => o.id === e.target.value);
                  setUsuarioId(e.target.value);
                  if (elegido?.rolSugerido && roles.includes(elegido.rolSugerido))
                    setRol(elegido.rolSugerido);
                }}
              >
                <option value="">Elegir…</option>
                {opciones.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.etiqueta}
                  </option>
                ))}
              </select>
            )}
          </Campo>
        )}
        <Campo etiqueta="Id del usuario en Supabase" ayuda="El `sub` del JWT de la persona invitada.">
          {(p) => (
            <input
              {...p}
              required
              value={usuarioId}
              onChange={(e) => setUsuarioId(e.target.value)}
              className={`${p.className} font-mono`}
              placeholder="00000000-0000-0000-0000-000000000000"
            />
          )}
        </Campo>
        <div className="grid gap-4 sm:grid-cols-2">
          <Campo etiqueta="Nombre declarado (opcional)">
            {(p) => (
              <input {...p} maxLength={200} value={nombre} onChange={(e) => setNombre(e.target.value)} />
            )}
          </Campo>
          <Campo etiqueta="Cédula o RUC declarados (opcional)">
            {(p) => (
              <input
                {...p}
                maxLength={20}
                inputMode="numeric"
                value={identificacion}
                onChange={(e) => setIdentificacion(e.target.value)}
              />
            )}
          </Campo>
        </div>
        <AvisoError error={agregar.error} />
        <div className="flex justify-end gap-2">
          <Boton variante="secundario" onClick={alCerrar}>
            Cancelar
          </Boton>
          <Boton type="submit" cargando={agregar.isPending} disabled={!usuarioId.trim()}>
            Invitar
          </Boton>
        </div>
      </form>
    </Dialogo>
  );
}

// --- Documentos -----------------------------------------------------------------------------------------------

function Documentos({ expediente }: { readonly expediente: Expediente }) {
  const { usuario } = useGobernanza();
  const huerfanos = expediente.documentos.filter((d) => !expediente.partes.some((p) => p.id === d.parteId));
  if (expediente.partes.length === 0) {
    return (
      <Tarjeta titulo="Documentos" icono={<FileText className="size-5" />}>
        <Vacio titulo="Sin partes todavía">Invite a las partes para que suban sus documentos.</Vacio>
      </Tarjeta>
    );
  }
  return (
    <>
      {expediente.partes.map((parte) => (
        <DocumentosDeParte
          key={parte.id}
          expediente={expediente}
          parte={parte}
          esMia={parte.externalUserId === usuario.id}
          documentos={expediente.documentos.filter((d) => d.parteId === parte.id)}
        />
      ))}
      {huerfanos.length > 0 && (
        <Tarjeta titulo="Otros documentos" icono={<FileText className="size-5" />}>
          <ListaDocumentos expediente={expediente} documentos={huerfanos} esMia={false} />
        </Tarjeta>
      )}
    </>
  );
}

function DocumentosDeParte({
  expediente,
  parte,
  documentos,
  esMia,
}: {
  readonly expediente: Expediente;
  readonly parte: Parte;
  readonly documentos: readonly Documento[];
  readonly esMia: boolean;
}) {
  const [subiendo, setSubiendo] = useState(false);
  const abierto = ["ABIERTO", "EN_VALIDACION", "APROBADO"].includes(expediente.estado);
  return (
    <Tarjeta
      titulo={`Documentos del ${ROLES_PARTE[parte.rol].toLowerCase()}`}
      descripcion={
        esMia ? "Suba sus documentos: el motor IA los valida y el oráculo los atesta on-chain." : undefined
      }
      icono={<FileText className="size-5" />}
      acciones={
        esMia &&
        abierto && (
          <Boton tamano="sm" icono={<Upload className="size-3.5" />} onClick={() => setSubiendo(true)}>
            Subir documento
          </Boton>
        )
      }
    >
      {documentos.length === 0 ? (
        <p className="text-sm text-slate-500">Sin documentos todavía.</p>
      ) : (
        <ListaDocumentos expediente={expediente} documentos={documentos} esMia={esMia} />
      )}
      {esMia && (
        <DialogoSubir expediente={expediente} abierto={subiendo} alCerrar={() => setSubiendo(false)} />
      )}
    </Tarjeta>
  );
}

function ListaDocumentos({
  expediente,
  documentos,
  esMia,
}: {
  readonly expediente: Expediente;
  readonly documentos: readonly Documento[];
  readonly esMia: boolean;
}) {
  // Los más recientes primero; a igual fecha, por tipo, para que el orden no cambie entre cargas.
  const ordenados = [...documentos].sort(
    (a, b) => (b.creadoEn ?? "").localeCompare(a.creadoEn ?? "") || a.tipo.localeCompare(b.tipo),
  );
  return (
    <ul className="space-y-3">
      {ordenados.map((d) => (
        <FilaDocumento key={d.id} expediente={expediente} documento={d} esMio={esMia} />
      ))}
    </ul>
  );
}

function FilaDocumento({
  expediente,
  documento,
  esMio,
}: {
  readonly expediente: Expediente;
  readonly documento: Documento;
  readonly esMio: boolean;
}) {
  const { usuario } = useGobernanza();
  const esAdmin = usuario.rol === "ADMIN";
  const [verIa, setVerIa] = useState(documento.estado === "REVISION_HUMANA" && esAdmin);
  const [revisando, setRevisando] = useState(false);
  const [revocando, setRevocando] = useState(false);
  const procesado = !["RECIBIDO", "PROCESANDO"].includes(documento.estado);
  const validacion = useValidacion(documento.id, verIa && procesado && (esMio || esAdmin));
  const { atestacion } = documento;
  // El arrendador del expediente ve los archivos de su arrendatario (ADR 0029).
  const titular = expediente.partes.find((p) => p.id === documento.parteId);
  const esArrendadorDelExpediente = expediente.partes.some(
    (p) => p.rol === "ARRENDADOR" && p.externalUserId === usuario.id,
  );
  const puedeVerArchivo = esMio || esAdmin || (titular?.rol === "ARRENDATARIO" && esArrendadorDelExpediente);

  return (
    <li className="rounded-lg border border-slate-200 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-slate-900">{TIPOS_DOCUMENTO[documento.tipo]}</span>
            <EstadoDocumentoInsignia estado={documento.estado} />
          </div>
          <p className="mt-0.5 text-xs text-slate-500">Recibido {formatearFechaHora(documento.creadoEn)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {puedeVerArchivo && <BotonVerDocumento documentoId={documento.id} tipo={documento.tipo} />}
          {procesado && (esMio || esAdmin) && (
            <Boton
              tamano="sm"
              variante={verIa ? "secundario" : "fantasma"}
              icono={<BrainCircuit className="size-3.5" />}
              onClick={() => setVerIa((v) => !v)}
            >
              Resultado IA
            </Boton>
          )}
          {documento.huella && documento.estado === "ATESTADO" && <QrHuella huella={documento.huella} />}
          {esAdmin && documento.estado === "REVISION_HUMANA" && (
            <Boton
              tamano="sm"
              variante="primario"
              icono={<Gavel className="size-3.5" />}
              onClick={() => setRevisando(true)}
            >
              Resolver revisión
            </Boton>
          )}
          {esAdmin && documento.estado === "ATESTADO" && !atestacion?.revocada && (
            <Boton
              tamano="sm"
              variante="fantasma"
              className="text-rose-700 hover:bg-rose-50 hover:text-rose-800"
              icono={<ShieldAlert className="size-3.5" />}
              onClick={() => setRevocando(true)}
            >
              Revocar
            </Boton>
          )}
        </div>
      </div>

      {documento.motivoRechazo && (
        <p className="mt-2 rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {documento.motivoRechazo}
        </p>
      )}

      <dl className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
        {documento.huella && (
          <Dato etiqueta="Huella con sal (on-chain)">
            <Hash valor={documento.huella} />
          </Dato>
        )}
        {atestacion && (
          <>
            <Dato etiqueta="Atestación EAS">
              <span className="inline-flex items-center gap-1">
                <BadgeCheck
                  className={`size-3.5 ${atestacion.revocada ? "text-rose-500" : "text-emerald-600"}`}
                />
                <Hash valor={atestacion.easUid} />
                {atestacion.revocada && <Insignia tono="peligro">Revocada</Insignia>}
              </span>
            </Dato>
            <Dato etiqueta="Transacción">
              <EnlaceExplorador tipo="tx" valor={atestacion.txHash} />
            </Dato>
            <Dato etiqueta="Atestado">{formatearFechaHora(atestacion.atestadaEn)}</Dato>
          </>
        )}
      </dl>

      {verIa && procesado && (
        <div className="mt-3">
          {validacion.isPending ? (
            <Cargando texto="Consultando el resultado del motor IA…" />
          ) : validacion.error ? (
            <AvisoError error={validacion.error} />
          ) : (
            <ResultadoIa validacion={validacion.data} />
          )}
        </div>
      )}

      {revisando && validacion.data && (
        <DialogoRevision
          expedienteId={expediente.id}
          documentoId={documento.id}
          tipo={documento.tipo}
          validacionId={validacion.data.id}
          alCerrar={() => setRevisando(false)}
        />
      )}
      {revisando && !validacion.data && (
        <Dialogo abierto alCerrar={() => setRevisando(false)} titulo="Resolver revisión">
          <Cargando texto="Cargando la validación…" />
        </Dialogo>
      )}
      <DialogoRevocar
        expedienteId={expediente.id}
        documentoId={documento.id}
        abierto={revocando}
        alCerrar={() => setRevocando(false)}
      />
    </li>
  );
}

function DialogoSubir({
  expediente,
  abierto,
  alCerrar,
}: {
  readonly expediente: Expediente;
  readonly abierto: boolean;
  readonly alCerrar: () => void;
}) {
  const subir = useSubirDocumento(expediente.id);
  const [tipo, setTipo] = useState<TipoDocumento>("CEDULA");
  const [archivo, setArchivo] = useState<File | null>(null);
  const grande = archivo !== null && archivo.size > TAMANO_MAXIMO;
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    if (!archivo) return;
    subir.mutate(
      { tipo, archivo },
      {
        onSuccess: () => {
          setArchivo(null);
          alCerrar();
        },
      },
    );
  };
  return (
    <Dialogo
      abierto={abierto}
      alCerrar={alCerrar}
      titulo="Subir documento"
      descripcion="El archivo se guarda cifrado. A la cadena solo llega su huella con sal, nunca el contenido (ADR 0018)."
    >
      <form onSubmit={enviar} className="space-y-4">
        <Campo etiqueta="Tipo de documento">
          {(p) => (
            <select {...p} value={tipo} onChange={(e) => setTipo(e.target.value as TipoDocumento)}>
              {TIPOS.map((t) => (
                <option key={t} value={t}>
                  {TIPOS_DOCUMENTO[t]}
                </option>
              ))}
            </select>
          )}
        </Campo>
        <Campo etiqueta="Archivo" ayuda="PDF, JPG o PNG de hasta 15 MB.">
          {(p) => (
            <input
              {...p}
              type="file"
              accept="application/pdf,image/jpeg,image/png"
              onChange={(e) => setArchivo(e.target.files?.[0] ?? null)}
              className={`${p.className} file:mr-3 file:rounded-md file:border-0 file:bg-sky-50 file:px-3 file:py-1 file:text-sm file:font-medium file:text-sky-700`}
            />
          )}
        </Campo>
        {grande && <p className="text-sm text-rose-700">El archivo supera los 15 MB.</p>}
        <AvisoError error={subir.error} />
        <div className="flex justify-end gap-2">
          <Boton variante="secundario" onClick={alCerrar}>
            Cancelar
          </Boton>
          <Boton
            type="submit"
            cargando={subir.isPending}
            disabled={!archivo || grande}
            icono={<Upload className="size-4" />}
          >
            Subir y validar
          </Boton>
        </div>
      </form>
    </Dialogo>
  );
}

/** Campo de motivo de 10 a 1000 caracteres, sin datos personales: queda en la bitácora y su hash va firmado. */
function CampoMotivo({
  valor,
  alCambiar,
}: {
  readonly valor: string;
  readonly alCambiar: (v: string) => void;
}) {
  return (
    <Campo
      etiqueta="Motivo"
      ayuda="De 10 a 1000 caracteres, sin datos personales: queda en la bitácora y on-chain viaja solo su hash."
    >
      {(p) => (
        <textarea
          {...p}
          rows={3}
          minLength={10}
          maxLength={1000}
          required
          value={valor}
          onChange={(e) => alCambiar(e.target.value)}
        />
      )}
    </Campo>
  );
}

function DialogoRevision({
  expedienteId,
  documentoId,
  tipo,
  validacionId,
  alCerrar,
}: {
  readonly expedienteId: string;
  readonly documentoId: string;
  readonly tipo: Documento["tipo"];
  readonly validacionId: string;
  readonly alCerrar: () => void;
}) {
  const decidir = useDecidirRevision(expedienteId, documentoId);
  const [motivo, setMotivo] = useState("");
  const valido = motivo.trim().length >= 10;
  const resolver = (decision: "APROBADO" | "RECHAZADO") =>
    decidir.mutate({ validacionId, decision, motivo: motivo.trim() }, { onSuccess: alCerrar });
  return (
    <Dialogo
      abierto
      alCerrar={alCerrar}
      titulo="Resolver revisión humana"
      descripcion="Revise el archivo original. La aprobación se firma con EIP-712 (DecisionRevision) con su cuenta custodiada y el oráculo atesta el documento on-chain."
      ancho="amplio"
    >
      <form onSubmit={(e) => e.preventDefault()} className="space-y-4">
        <VistaArchivo documentoId={documentoId} tipo={tipo} alto="h-[50vh]" />
        <CampoMotivo valor={motivo} alCambiar={setMotivo} />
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
            Aprobar y atestar
          </Boton>
        </div>
      </form>
    </Dialogo>
  );
}

function DialogoRevocar({
  expedienteId,
  documentoId,
  abierto,
  alCerrar,
}: {
  readonly expedienteId: string;
  readonly documentoId: string;
  readonly abierto: boolean;
  readonly alCerrar: () => void;
}) {
  const revocar = useRevocarAtestacion(expedienteId);
  const [motivo, setMotivo] = useState("");
  return (
    <Dialogo
      abierto={abierto}
      alCerrar={alCerrar}
      titulo="Revocar la atestación"
      descripcion="Para un fraude o error detectado después de certificar. Los contratos activos no cambian; el documento ya no sirve para contratos nuevos."
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          revocar.mutate({ documentoId, motivo: motivo.trim() }, { onSuccess: alCerrar });
        }}
        className="space-y-4"
      >
        <CampoMotivo valor={motivo} alCambiar={setMotivo} />
        <AvisoError error={revocar.error} />
        <div className="flex justify-end gap-2">
          <Boton variante="secundario" onClick={alCerrar}>
            Cancelar
          </Boton>
          <Boton
            type="submit"
            variante="peligro"
            cargando={revocar.isPending}
            disabled={motivo.trim().length < 10}
          >
            Revocar on-chain
          </Boton>
        </div>
      </form>
    </Dialogo>
  );
}

// --- Contrato -------------------------------------------------------------------------------------------------

function SeccionContrato({ expediente }: { readonly expediente: Expediente }) {
  const { usuario } = useGobernanza();
  const rutas = useRutas();
  const soyArrendador = expediente.partes.some(
    (p) => p.externalUserId === usuario.id && p.rol === "ARRENDADOR",
  );
  const puedeGenerar = expediente.estado === "APROBADO" && (usuario.rol === "ADMIN" || soyArrendador);
  return (
    <Tarjeta titulo="Contrato inteligente" icono={<ScrollText className="size-5" />}>
      {expediente.contratoId ? (
        <div className="space-y-3">
          <p className="text-sm text-slate-600">El contrato vive en el LeaseManager de la red Besu.</p>
          <Link
            to={rutas.contrato(expediente.contratoId)}
            className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-3.5 py-2 text-sm font-medium text-white shadow-sm hover:bg-sky-700"
          >
            <ScrollText className="size-4" /> Ver contrato
          </Link>
        </div>
      ) : puedeGenerar ? (
        <FormularioContrato expedienteId={expediente.id} />
      ) : (
        <p className="text-sm text-slate-500">
          Se genera cuando el expediente queda <strong>Aprobado</strong>: el arrendador y el arrendatario con
          sus documentos obligatorios atestados on-chain.
        </p>
      )}
    </Tarjeta>
  );
}

function FormularioContrato({ expedienteId }: { readonly expedienteId: string }) {
  const generar = useGenerarContrato(expedienteId);
  const { pagosHabilitados } = useGobernanza();
  const navegar = useNavigate();
  const rutas = useRutas();
  const inicioPorOmision = hoy();
  const [canon, setCanon] = useState("450.00");
  const [deposito, setDeposito] = useState("900.00");
  const [inicio, setInicio] = useState(inicioPorOmision);
  const [fin, setFin] = useState(`${Number(inicioPorOmision.slice(0, 4)) + 1}${inicioPorOmision.slice(4)}`);
  const [dia, setDia] = useState("5");
  const valido =
    esMonto(canon) &&
    Number(canon) > 0 &&
    (!pagosHabilitados || esMonto(deposito)) &&
    fin > inicio &&
    (!pagosHabilitados || (Number(dia) >= 1 && Number(dia) <= 28));
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    generar.mutate(
      {
        canonMensual: { monto: canon.trim(), moneda: "USD" },
        // Sin el módulo de pagos (ADR 0030) no hay depósito: el contrato fija sus períodos desde el día de inicio.
        deposito: { monto: pagosHabilitados ? deposito.trim() : "0.00", moneda: "USD" },
        inicio,
        fin,
        diaDePago: pagosHabilitados ? Number(dia) : Math.min(Number(inicio.slice(8, 10)), 28),
      },
      { onSuccess: (contrato) => navegar(rutas.contrato(contrato.id)) },
    );
  };
  return (
    <form onSubmit={enviar} className="space-y-3">
      <p className="text-sm text-slate-600">
        {pagosHabilitados
          ? "El expediente está aprobado. La API fija el calendario con la política vigente y el oráculo registra el arriendo on-chain."
          : "El expediente está aprobado. El oráculo registra el contrato on-chain con sus términos, y luego lo firman ambas partes."}
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Campo etiqueta="Canon mensual (USD)">
          {(p) => (
            <input {...p} inputMode="decimal" value={canon} onChange={(e) => setCanon(e.target.value)} />
          )}
        </Campo>
        {pagosHabilitados && (
          <Campo etiqueta="Depósito (USD)">
            {(p) => (
              <input
                {...p}
                inputMode="decimal"
                value={deposito}
                onChange={(e) => setDeposito(e.target.value)}
              />
            )}
          </Campo>
        )}
        <Campo etiqueta="Inicio">
          {(p) => <input {...p} type="date" value={inicio} onChange={(e) => setInicio(e.target.value)} />}
        </Campo>
        <Campo etiqueta="Fin">
          {(p) => <input {...p} type="date" value={fin} onChange={(e) => setFin(e.target.value)} />}
        </Campo>
        {pagosHabilitados && (
          <Campo etiqueta="Día de pago (1 a 28)">
            {(p) => (
              <input
                {...p}
                type="number"
                min={1}
                max={28}
                value={dia}
                onChange={(e) => setDia(e.target.value)}
              />
            )}
          </Campo>
        )}
      </div>
      <AvisoError error={generar.error} />
      <Boton
        type="submit"
        className="w-full"
        cargando={generar.isPending}
        disabled={!valido}
        icono={<ScrollText className="size-4" />}
      >
        Generar contrato
      </Boton>
    </form>
  );
}
