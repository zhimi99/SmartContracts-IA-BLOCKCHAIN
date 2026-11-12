import type { Inmueble, Postulacion, TipoDocumento } from "@gobernanza/sdk";
// El simulador usa el mismo puntaje BEMANI que el dominio de la API (ADR 0028): es una función pura, sin
// dependencias, así que la demo muestra exactamente el algoritmo que corre en el servidor.
import { calcularPuntaje, type DocumentoEvaluado } from "../../../api/src/domain/puntaje";
import type { EstadoSimulador, InmuebleSimulado, PostulacionSimulada, UsuarioSimulado } from "./estado";

/** Documentos obligatorios del arrendatario en la política v1 (apps/api/src/domain/politica.ts). */
const OBLIGATORIOS_ARRENDATARIO: TipoDocumento[] = ["CEDULA", "ROL_DE_PAGOS"];

const centavos = (monto: string) => BigInt(Math.round(Number(monto) * 100));

/** Comportamiento del postulante en los contratos simulados donde fue arrendatario. */
function historial(estado: EstadoSimulador, postulanteId: string, excluirExpedienteId: string) {
  const contratos = estado.contratos.filter((c) => {
    if (c.expedienteId === excluirExpedienteId) return false;
    if (!["ACTIVO", "EN_MORA", "TERMINADO"].includes(c.estado)) return false;
    const e = estado.expedientes.find((x) => x.id === c.expedienteId);
    return e?.partes.some((p) => p.rol === "ARRENDATARIO" && p.externalUserId === postulanteId) ?? false;
  });
  const pagos = estado.pagos.filter(
    (p) => p.estado === "REGISTRADO" && contratos.some((c) => c.id === p.contratoId),
  );
  const conMulta = pagos.filter((p) => Number(p.multa?.monto ?? 0) > 0).length;
  return {
    contratos: contratos.length,
    terminados: contratos.filter((c) => c.estado === "TERMINADO").length,
    enMora: contratos.filter((c) => c.estado === "EN_MORA").length,
    conDeuda: contratos.filter((c) => Number(c.onChain?.deuda?.monto ?? 0) > 0).length,
    pagosPuntuales: pagos.length - conMulta,
    pagosConMulta: conMulta,
  };
}

/** Documentos vigentes del postulante y su puntaje, como `evaluar` en apps/api/src/application/postulaciones.ts. */
export function evaluar(estado: EstadoSimulador, p: PostulacionSimulada, inmueble: InmuebleSimulado) {
  const e = estado.expedientes.find((x) => x.id === p.expedienteId);
  const parte = e?.partes.find((x) => x.externalUserId === p.postulanteId);
  const vigentes = new Map<TipoDocumento, (typeof estado.documentos)[number]>();
  for (const d of estado.documentos
    .filter((x) => x.parteId === parte?.id)
    .sort((a, b) => (b.creadoEn ?? "").localeCompare(a.creadoEn ?? ""))) {
    if (!vigentes.has(d.tipo)) vigentes.set(d.tipo, d);
  }
  let ingresoVerificado: bigint | undefined;
  const documentos = [...vigentes.values()].map((d) => {
    const v = estado.validaciones.filter((x) => x.documentoId === d.id).at(-1);
    const neto = v?.camposExtraidos?.ingresoNeto;
    if (d.tipo === "ROL_DE_PAGOS" && d.estado === "ATESTADO" && typeof neto === "string") {
      ingresoVerificado = centavos(neto);
    }
    return {
      id: d.id,
      tipo: d.tipo,
      estado: d.estado,
      ...(v ? { scoreIa: v.score } : {}),
      revisadoPorHumano: v?.revisionHumana?.decision === "APROBADO",
    };
  });
  const evaluados: DocumentoEvaluado[] = documentos.map(({ id: _, ...d }) => d);
  const puntaje = calcularPuntaje({
    canon: centavos(inmueble.canonMensual.monto),
    capacidad: inmueble.capacidad,
    admiteMascotas: inmueble.admiteMascotas,
    disponibleDesde: inmueble.disponibleDesde,
    ocupantes: p.ocupantes,
    mascotas: p.mascotas,
    fechaIngreso: p.fechaIngreso,
    ingresoDeclarado: centavos(p.ingresoMensual.monto),
    ...(ingresoVerificado !== undefined ? { ingresoVerificado } : {}),
    obligatorios: OBLIGATORIOS_ARRENDATARIO,
    documentos: evaluados,
    historial: historial(estado, p.postulanteId, p.expedienteId),
  });
  return { documentos, puntaje };
}

/** Vista de la postulación con lo que cada rol puede ver, como `vistaPostulacion` en la API. */
export function vistaPostulacion(
  estado: EstadoSimulador,
  p: PostulacionSimulada,
  usuario: UsuarioSimulado,
): Postulacion {
  const inmueble = estado.inmuebles.find((i) => i.id === p.inmuebleId) as InmuebleSimulado;
  const { documentos, puntaje } = evaluar(estado, p, inmueble);
  const esPostulante = usuario.id === p.postulanteId;
  const esAdmin = usuario.rol === "ADMIN";
  const veIdentidad = esPostulante || esAdmin || inmueble.arrendadorId === usuario.id;
  const { nombrePostulante, ingresoMensual, mensaje, ...resto } = p;
  return {
    ...resto,
    inmueble: { titulo: inmueble.titulo, sector: inmueble.sector, canonMensual: inmueble.canonMensual },
    ...(veIdentidad ? { nombrePostulante } : {}),
    ...(esPostulante || esAdmin ? { ingresoMensual } : {}),
    ...(veIdentidad && mensaje ? { mensaje } : {}),
    documentos,
    puntaje: { ...puntaje, componentes: [...puntaje.componentes], sugerencias: [...puntaje.sugerencias] },
  };
}

export function vistaInmueble(
  estado: EstadoSimulador,
  i: InmuebleSimulado,
  usuario: UsuarioSimulado,
): Inmueble {
  const { arrendadorId, ...resto } = i;
  const propio = arrendadorId === usuario.id;
  const delInmueble = estado.postulaciones.filter((p) => p.inmuebleId === i.id);
  const mia = delInmueble.find(
    (p) => p.postulanteId === usuario.id && (p.estado === "ENVIADA" || p.estado === "ACEPTADA"),
  );
  return {
    ...resto,
    propio,
    ...(propio || usuario.rol === "ADMIN" || usuario.rol === "AUDITOR"
      ? {
          postulaciones: {
            total: delInmueble.length,
            pendientes: delInmueble.filter((p) => p.estado === "ENVIADA").length,
          },
        }
      : {}),
    ...(usuario.rol === "ARRENDATARIO" ? { miPostulacionId: mia?.id ?? null } : {}),
  };
}
