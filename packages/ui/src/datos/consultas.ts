import {
  type AgregarParte,
  type ConfirmacionDeposito,
  type Contrato,
  type CrearExpediente,
  type DecisionPostulacion,
  type DecisionRevision,
  type DecisionSolicitud,
  type EstadoExpediente,
  type EstadoInmueble,
  type EstadoPostulacion,
  type Expediente,
  exigir,
  type GenerarContrato,
  type MotivoTerminacion,
  nuevaClaveIdempotencia,
  type Pago,
  type Postulacion,
  type Postular,
  type PublicarInmueble,
  type RegistrarPago,
  type RegistrarPagoMulta,
  type RevocacionAtestacion,
  type TipoDocumento,
  type TipoInmueble,
} from "@gobernanza/sdk";
import {
  type QueryKey,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useGobernanza } from "../contexto";

/** Claves de caché: una por recurso de la API. */
export const claves = {
  expedientes: (filtros: FiltrosBandeja) => ["gobernanza", "expedientes", filtros] as const,
  expediente: (id: string) => ["gobernanza", "expediente", id] as const,
  validacion: (documentoId: string) => ["gobernanza", "validacion", documentoId] as const,
  contrato: (id: string) => ["gobernanza", "contrato", id] as const,
  pagos: (contratoId: string) => ["gobernanza", "pagos", contratoId] as const,
  auditoria: (entidad: string) => ["gobernanza", "auditoria", entidad] as const,
  verificacion: (huella: string) => ["gobernanza", "verificacion", huella] as const,
  salud: () => ["gobernanza", "salud"] as const,
  inmuebles: (filtros: FiltrosCatalogo) => ["gobernanza", "inmuebles", filtros] as const,
  inmueble: (id: string) => ["gobernanza", "inmueble", id] as const,
  postulaciones: (filtros: FiltrosPostulaciones) => ["gobernanza", "postulaciones", filtros] as const,
  postulacion: (id: string) => ["gobernanza", "postulacion", id] as const,
};

export interface FiltrosCatalogo {
  readonly propios?: boolean;
  readonly tipo?: TipoInmueble;
  readonly estado?: EstadoInmueble;
  readonly canonMaximo?: string;
  readonly habitacionesMinimas?: number;
}

export interface FiltrosPostulaciones {
  readonly inmuebleId?: string;
  readonly estado?: EstadoPostulacion;
}

export interface FiltrosBandeja {
  readonly estado?: EstadoExpediente;
  readonly externalPropertyId?: string;
}

/**
 * Intervalo de consulta: seguido mientras la IA o el oráculo trabajan (las operaciones responden 202 y avisan por
 * webhook al backend; el navegador vuelve a consultar el recurso), y sin consultas cuando nada está en curso.
 */
function useIntervalo(enCurso: (dato: unknown) => boolean) {
  const { intervaloSeguimientoMs, seguimientoHasta } = useGobernanza();
  return (consulta: { queryHash: string; state: { data: unknown } }) => {
    if (Date.now() < seguimientoHasta) return intervaloSeguimientoMs;
    if (!enCurso(consulta.state.data)) return false;
    return intervaloSinCambios(consulta.queryHash, consulta.state.data, intervaloSeguimientoMs);
  };
}

/** Consultas seguidas tras el último cambio del recurso; luego cada `LENTO` intervalos, y después se detiene. */
const RAPIDO = 60;
const LENTO = 5;
const MAXIMO = 300;
const cambios = new Map<string, { dato: unknown; desde: number }>();

/**
 * Un recurso «en curso» que no cambia (el oráculo caído, un estado que nunca se resuelve) no se consulta para
 * siempre: el intervalo se espacia y se detiene; volver a la pestaña o una acción nueva lo reactivan.
 */
export function intervaloSinCambios(clave: string, dato: unknown, base: number, ahora = Date.now()) {
  const previo = cambios.get(clave);
  if (!previo || previo.dato !== dato) {
    cambios.set(clave, { dato, desde: ahora });
    return base;
  }
  const quieto = ahora - previo.desde;
  if (quieto < base * RAPIDO) return base;
  if (quieto < base * MAXIMO) return base * LENTO;
  return false;
}

export function useExpedientes(filtros: FiltrosBandeja) {
  const { api } = useGobernanza();
  return useInfiniteQuery({
    queryKey: claves.expedientes(filtros),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      exigir(
        api.GET("/v1/expedientes", {
          params: {
            query: {
              limit: 20,
              ...(filtros.estado ? { estado: filtros.estado } : {}),
              ...(filtros.externalPropertyId ? { externalPropertyId: filtros.externalPropertyId } : {}),
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
        }),
      ),
    getNextPageParam: (pagina) => pagina.nextCursor ?? undefined,
  });
}

/** Documentos que la IA o el oráculo todavía están procesando. */
const DOCUMENTO_EN_CURSO = new Set(["RECIBIDO", "PROCESANDO", "APROBADO"]);

export const expedienteEnCurso = (dato: unknown) =>
  ((dato as Expediente | undefined)?.documentos ?? []).some((d) => DOCUMENTO_EN_CURSO.has(d.estado));

/** `seguir: false` cuando el expediente solo se muestra como contexto (por ejemplo, en la página del contrato). */
export function useExpediente(id: string, { seguir = true }: { seguir?: boolean } = {}) {
  const { api } = useGobernanza();
  const intervalo = useIntervalo(expedienteEnCurso);
  const refetchInterval = seguir ? intervalo : false;
  return useQuery({
    queryKey: claves.expediente(id),
    queryFn: () =>
      exigir(api.GET("/v1/expedientes/{expedienteId}", { params: { path: { expedienteId: id } } })),
    refetchInterval,
  });
}

export function useValidacion(documentoId: string, habilitada = true) {
  const { api } = useGobernanza();
  return useQuery({
    queryKey: claves.validacion(documentoId),
    queryFn: () =>
      exigir(api.GET("/v1/documentos/{documentoId}/validacion", { params: { path: { documentoId } } })),
    enabled: habilitada,
  });
}

/**
 * Archivo original de un documento (ADR 0029). Trae datos personales en claro: no se guarda en la caché al cerrar
 * el visor (`gcTime: 0`) ni se vuelve a pedir solo, y cada consulta queda en la bitácora de la API.
 */
export function useArchivoDocumento(documentoId: string, habilitada = true) {
  const { api } = useGobernanza();
  return useQuery({
    queryKey: ["archivo-documento", documentoId],
    queryFn: () =>
      exigir(
        api.GET("/v1/documentos/{documentoId}/archivo", {
          params: { path: { documentoId } },
          parseAs: "blob",
        }),
      ) as Promise<Blob>,
    enabled: habilitada,
    gcTime: 0,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

/** Un contrato BORRADOR sin motivo de rechazo espera que el oráculo lo registre on-chain. */
export const contratoEnCurso = (dato: unknown) => {
  const contrato = dato as Contrato | undefined;
  return contrato?.estado === "BORRADOR" && !contrato.motivoRechazo;
};

export function useContrato(id: string) {
  const { api } = useGobernanza();
  const refetchInterval = useIntervalo(contratoEnCurso);
  return useQuery({
    queryKey: claves.contrato(id),
    queryFn: () => exigir(api.GET("/v1/contratos/{contratoId}", { params: { path: { contratoId: id } } })),
    refetchInterval,
  });
}

export const pagosEnCurso = (dato: unknown) =>
  ((dato as { items?: Pago[] } | undefined)?.items ?? []).some((p) => p.estado === "PENDIENTE_ONCHAIN");

export function usePagos(contratoId: string, habilitada = true) {
  const { api } = useGobernanza();
  const refetchInterval = useIntervalo(pagosEnCurso);
  return useQuery({
    queryKey: claves.pagos(contratoId),
    queryFn: () => exigir(api.GET("/v1/contratos/{contratoId}/pagos", { params: { path: { contratoId } } })),
    enabled: habilitada,
    refetchInterval,
  });
}

export function useAuditoria(entidad: string) {
  const { api } = useGobernanza();
  return useInfiniteQuery({
    queryKey: claves.auditoria(entidad),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      exigir(
        api.GET("/v1/auditoria", {
          params: {
            query: {
              limit: 50,
              ...(entidad ? { entidad } : {}),
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
        }),
      ),
    getNextPageParam: (pagina) => pagina.nextCursor ?? undefined,
  });
}

export const HUELLA = /^0x[a-fA-F0-9]{64}$/;

export function useVerificacion(huella: string) {
  const { api } = useGobernanza();
  return useQuery({
    queryKey: claves.verificacion(huella.toLowerCase()),
    queryFn: () => exigir(api.GET("/v1/verificar/{hash}", { params: { path: { hash: huella } } })),
    enabled: HUELLA.test(huella),
  });
}

// --- Operaciones ---------------------------------------------------------------------------------------------

/**
 * Cada operación lleva su `Idempotency-Key`, refresca los recursos que cambia y, si responde 202, consulta seguido
 * hasta reflejar el desenlace del motor IA o del oráculo.
 */
function useOperacion<V, R>(
  ejecutar: (variables: V, clave: string) => Promise<R>,
  afectadas: (variables: V, resultado: R) => readonly QueryKey[],
) {
  const cache = useQueryClient();
  const { seguir } = useGobernanza();
  return useMutation({
    mutationFn: (variables: V) => ejecutar(variables, nuevaClaveIdempotencia()),
    onSuccess: async (resultado, variables) => {
      seguir();
      await Promise.all([
        ...afectadas(variables, resultado).map((queryKey) => cache.invalidateQueries({ queryKey })),
        cache.invalidateQueries({ queryKey: ["gobernanza", "expedientes"] }),
        cache.invalidateQueries({ queryKey: ["gobernanza", "auditoria"] }),
      ]);
    },
  });
}

const idem = (clave: string) => ({ "Idempotency-Key": clave });

export function useCrearExpediente() {
  const { api } = useGobernanza();
  return useOperacion(
    (datos: CrearExpediente, clave) =>
      exigir(api.POST("/v1/expedientes", { params: { header: idem(clave) }, body: datos })),
    () => [],
  );
}

export function useAgregarParte(expedienteId: string) {
  const { api } = useGobernanza();
  return useOperacion(
    (datos: AgregarParte, clave) =>
      exigir(
        api.POST("/v1/expedientes/{expedienteId}/partes", {
          params: { path: { expedienteId }, header: idem(clave) },
          body: datos,
        }),
      ),
    () => [claves.expediente(expedienteId)],
  );
}

export function useSubirDocumento(expedienteId: string) {
  const { api } = useGobernanza();
  return useOperacion(
    ({ tipo, archivo }: { tipo: TipoDocumento; archivo: File }, clave) =>
      exigir(
        api.POST("/v1/expedientes/{expedienteId}/documentos", {
          params: { path: { expedienteId }, header: idem(clave) },
          // El contrato describe el archivo como binario; viaja como parte del formulario multipart.
          body: { tipo, archivo: archivo as unknown as string },
          bodySerializer: (cuerpo) => {
            const formulario = new FormData();
            formulario.set("tipo", cuerpo.tipo);
            formulario.set("archivo", cuerpo.archivo as unknown as Blob, archivo.name);
            return formulario;
          },
        }),
      ),
    () => [claves.expediente(expedienteId)],
  );
}

export function useDecidirRevision(expedienteId: string, documentoId: string) {
  const { api } = useGobernanza();
  return useOperacion(
    ({ validacionId, ...datos }: DecisionRevision & { validacionId: string }, clave) =>
      exigir(
        api.POST("/v1/validaciones/{validacionId}/decision", {
          params: { path: { validacionId }, header: idem(clave) },
          body: datos,
        }),
      ),
    () => [claves.expediente(expedienteId), claves.validacion(documentoId)],
  );
}

export function useRevocarAtestacion(expedienteId: string) {
  const { api } = useGobernanza();
  return useOperacion(
    ({ documentoId, ...datos }: RevocacionAtestacion & { documentoId: string }, clave) =>
      exigir(
        api.POST("/v1/documentos/{documentoId}/revocacion", {
          params: { path: { documentoId }, header: idem(clave) },
          body: datos,
        }),
      ),
    () => [claves.expediente(expedienteId)],
  );
}

export function useGenerarContrato(expedienteId: string) {
  const { api } = useGobernanza();
  return useOperacion(
    (datos: GenerarContrato, clave) =>
      exigir(
        api.POST("/v1/expedientes/{expedienteId}/contrato", {
          params: { path: { expedienteId }, header: idem(clave) },
          body: datos,
        }),
      ),
    () => [claves.expediente(expedienteId)],
  );
}

/** Operaciones sobre un contrato: todas refrescan el contrato y sus pagos. */
function useOperacionContrato<V>(
  contratoId: string,
  ejecutar: (variables: V, clave: string) => Promise<unknown>,
) {
  return useOperacion(ejecutar, () => [claves.contrato(contratoId), claves.pagos(contratoId)]);
}

export function useFirmarContrato(contratoId: string) {
  const { api } = useGobernanza();
  return useOperacionContrato(contratoId, (_: undefined, clave) =>
    exigir(
      api.POST("/v1/contratos/{contratoId}/firmas", {
        params: { path: { contratoId }, header: idem(clave) },
        body: { aceptaTerminos: true },
      }),
    ),
  );
}

export function useActivarContrato(contratoId: string) {
  const { api } = useGobernanza();
  return useOperacionContrato(contratoId, (datos: ConfirmacionDeposito, clave) =>
    exigir(
      api.POST("/v1/contratos/{contratoId}/activacion", {
        params: { path: { contratoId }, header: idem(clave) },
        body: datos,
      }),
    ),
  );
}

export function useRegistrarPago(contratoId: string) {
  const { api } = useGobernanza();
  return useOperacionContrato(contratoId, (datos: RegistrarPago, clave) =>
    exigir(
      api.POST("/v1/contratos/{contratoId}/pagos", {
        params: { path: { contratoId }, header: idem(clave) },
        body: datos,
      }),
    ),
  );
}

export function useRegistrarPagoMulta(contratoId: string) {
  const { api } = useGobernanza();
  return useOperacionContrato(contratoId, (datos: RegistrarPagoMulta, clave) =>
    exigir(
      api.POST("/v1/contratos/{contratoId}/pagos-multa", {
        params: { path: { contratoId }, header: idem(clave) },
        body: datos,
      }),
    ),
  );
}

export function useTerminarContrato(contratoId: string) {
  const { api } = useGobernanza();
  return useOperacionContrato(contratoId, (motivo: MotivoTerminacion, clave) =>
    exigir(
      api.POST("/v1/contratos/{contratoId}/terminacion", {
        params: { path: { contratoId }, header: idem(clave) },
        body: { motivo },
      }),
    ),
  );
}

export function useDecidirSolicitud(contratoId: string) {
  const { api } = useGobernanza();
  return useOperacionContrato(
    contratoId,
    ({ solicitudId, ...datos }: DecisionSolicitud & { solicitudId: string }, clave) =>
      exigir(
        api.POST("/v1/solicitudes/{solicitudId}/decision", {
          params: { path: { solicitudId }, header: idem(clave) },
          body: datos,
        }),
      ),
  );
}

// --- Catálogo y postulaciones (ADR 0028) --------------------------------------------------------------------

export function useInmuebles(filtros: FiltrosCatalogo) {
  const { api } = useGobernanza();
  return useInfiniteQuery({
    queryKey: claves.inmuebles(filtros),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      exigir(
        api.GET("/v1/inmuebles", {
          params: {
            query: {
              limit: 24,
              ...(filtros.propios ? { propios: true } : {}),
              ...(filtros.tipo ? { tipo: filtros.tipo } : {}),
              ...(filtros.estado ? { estado: filtros.estado } : {}),
              ...(filtros.canonMaximo ? { canonMaximo: filtros.canonMaximo } : {}),
              ...(filtros.habitacionesMinimas !== undefined
                ? { habitacionesMinimas: filtros.habitacionesMinimas }
                : {}),
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
        }),
      ),
    getNextPageParam: (pagina) => pagina.nextCursor ?? undefined,
  });
}

export function useInmueble(id: string) {
  const { api } = useGobernanza();
  return useQuery({
    queryKey: claves.inmueble(id),
    queryFn: () => exigir(api.GET("/v1/inmuebles/{inmuebleId}", { params: { path: { inmuebleId: id } } })),
    enabled: id !== "",
    retry: false,
  });
}

/** Postulaciones cuyos documentos la IA o el oráculo todavía procesan: su puntaje puede cambiar. */
const VERIFICACION_EN_CURSO = new Set(["EN_CURSO", "PENDIENTE"]);
const postulacionEnCurso = (p: Postulacion) =>
  p.estado === "ENVIADA" &&
  (VERIFICACION_EN_CURSO.has(p.puntaje.verificacion) ||
    p.documentos.some((d) => DOCUMENTO_EN_CURSO.has(d.estado)));

export const postulacionesEnCurso = (dato: unknown) =>
  ((dato as { pages?: { items: Postulacion[] }[] } | undefined)?.pages ?? []).some((pagina) =>
    pagina.items.some(postulacionEnCurso),
  );

export function usePostulaciones(filtros: FiltrosPostulaciones, { habilitada = true } = {}) {
  const { api } = useGobernanza();
  const refetchInterval = useIntervalo(postulacionesEnCurso);
  return useInfiniteQuery({
    queryKey: claves.postulaciones(filtros),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      exigir(
        api.GET("/v1/postulaciones", {
          params: {
            query: {
              limit: 20,
              ...(filtros.inmuebleId ? { inmuebleId: filtros.inmuebleId } : {}),
              ...(filtros.estado ? { estado: filtros.estado } : {}),
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
        }),
      ),
    getNextPageParam: (pagina) => pagina.nextCursor ?? undefined,
    enabled: habilitada,
    refetchInterval,
  });
}

export function usePostulacion(id: string) {
  const { api } = useGobernanza();
  const refetchInterval = useIntervalo((dato) => !!dato && postulacionEnCurso(dato as Postulacion));
  return useQuery({
    queryKey: claves.postulacion(id),
    queryFn: () =>
      exigir(api.GET("/v1/postulaciones/{postulacionId}", { params: { path: { postulacionId: id } } })),
    refetchInterval,
  });
}

const CATALOGO: readonly QueryKey[] = [
  ["gobernanza", "inmuebles"],
  ["gobernanza", "inmueble"],
  ["gobernanza", "postulaciones"],
  ["gobernanza", "postulacion"],
];

export function usePublicarInmueble() {
  const { api } = useGobernanza();
  return useOperacion(
    (datos: PublicarInmueble, clave) =>
      exigir(api.POST("/v1/inmuebles", { params: { header: idem(clave) }, body: datos })),
    () => CATALOGO,
  );
}

export function useCambiarEstadoInmueble(inmuebleId: string) {
  const { api } = useGobernanza();
  return useOperacion(
    (estado: "PUBLICADO" | "PAUSADO", clave) =>
      exigir(
        api.POST("/v1/inmuebles/{inmuebleId}/estado", {
          params: { path: { inmuebleId }, header: idem(clave) },
          body: { estado },
        }),
      ),
    () => CATALOGO,
  );
}

export function usePostular(inmuebleId: string) {
  const { api } = useGobernanza();
  return useOperacion(
    (datos: Postular, clave) =>
      exigir(
        api.POST("/v1/inmuebles/{inmuebleId}/postulaciones", {
          params: { path: { inmuebleId }, header: idem(clave) },
          body: datos,
        }),
      ),
    () => CATALOGO,
  );
}

export function useDecidirPostulacion(postulacionId: string) {
  const { api } = useGobernanza();
  return useOperacion(
    (datos: DecisionPostulacion, clave) =>
      exigir(
        api.POST("/v1/postulaciones/{postulacionId}/decision", {
          params: { path: { postulacionId }, header: idem(clave) },
          body: datos,
        }),
      ),
    () => CATALOGO,
  );
}

export function useRetirarPostulacion(postulacionId: string) {
  const { api } = useGobernanza();
  return useOperacion(
    (_: undefined, clave) =>
      exigir(
        api.POST("/v1/postulaciones/{postulacionId}/retiro", {
          params: { path: { postulacionId }, header: idem(clave) },
        }),
      ),
    () => CATALOGO,
  );
}
