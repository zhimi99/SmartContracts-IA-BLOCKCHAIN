import type {
  ArriendoOnChain,
  DecisionArriendo,
  EfectoOperacion,
  Instruccion,
  OperacionArriendo,
  ResultadoOperacion,
  SolicitudOperacion,
  TerminosArriendo,
} from "../../src/domain/arriendo.js";
import { FirmaInvalida, OperacionEnCurso, SimulacionRevertida } from "../../src/domain/errores.js";
import {
  type Atestacion,
  Decision,
  type DecisionAdministrador,
  type Direccion,
  type Hex,
  type ResultadoAtestacion,
  type ResultadoValidacion,
  type SolicitudAtestacion,
  type SolicitudRevocacion,
  TipoDocumento,
  type TransaccionPreparada,
} from "../../src/domain/modelos.js";
import type {
  Confirmacion,
  ConfirmacionOperacion,
  DatosAtestacion,
  DatosOperacion,
  Difusion,
  Ledger,
  LedgerArriendos,
  PublicadorOperaciones,
  PublicadorResultados,
  RepositorioAtestaciones,
  RepositorioOperaciones,
  VerificadorFirma,
} from "../../src/domain/puertos.js";

export const IDP: Direccion = "0x859f5418FB4d17e590E100A52b7E792729936653";
export const ADMIN: Direccion = "0x0CA71Ef2e85042Bd3e83a0C64EFA4496ee927aA0";
export const TERCERO: Direccion = "0x0000000000000000000000000000000000000bad";
export const RECEPTOR: Direccion = "0xcD41Fa35751333f0EF7752DBB70951DD117c513A";
export const EMITIDO_EN = 1_800_000_000;
export const AHORA = new Date((EMITIDO_EN + 60) * 1000);

export const bytes32 = (n: number): Hex => `0x${n.toString(16).padStart(64, "0")}`;
/** Digest EIP-712 que el `VerificadorFake` atribuye a cualquier resultado del IDP. */
export const DIGEST = bytes32(0xd1);
/** UID de la primera atestación que mina el `LedgerFake`. */
export const PRIMER_UID = bytes32(0xe000);

type CambiosSolicitud = Omit<Partial<SolicitudAtestacion>, "resultado"> & {
  resultado?: Partial<ResultadoValidacion>;
};

export function solicitud(cambios: CambiosSolicitud = {}): SolicitudAtestacion {
  return {
    id: "0b8f3c2e-5d41-4a7e-9c63-2f1e8d7a6b50",
    documentoId: "a3d5f7b9-1c2e-4a6b-8d0f-2e4c6a8b0d13",
    receptor: RECEPTOR,
    firma: "0xf1",
    ...cambios,
    resultado: {
      docHash: bytes32(1),
      tipo: TipoDocumento.CEDULA,
      score: 9512,
      modelVersion: bytes32(2),
      decision: Decision.APROBADO,
      emitidoEn: EMITIDO_EN,
      ...cambios.resultado,
    },
  };
}

type CambiosDecision = Partial<DecisionAdministrador>;

/** Resultado en revisión humana con la decisión aprobada por `ADMIN` (firma `0xa1`). */
export function revision(
  decision: CambiosDecision = {},
  cambios: CambiosSolicitud = {},
): SolicitudAtestacion {
  return solicitud({
    ...cambios,
    resultado: { decision: Decision.REVISION_HUMANA, score: 7800, ...cambios.resultado },
    decisionAdministrador: {
      docHash: bytes32(1),
      resultadoDigest: DIGEST,
      decision: Decision.APROBADO,
      motivoHash: bytes32(3),
      decididoEn: EMITIDO_EN + 30,
      firma: "0xa1",
      ...decision,
    },
  });
}

export function revocacion(cambios: Partial<SolicitudRevocacion> = {}): SolicitudRevocacion {
  return {
    id: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5e",
    documentoId: solicitud().documentoId,
    easUid: PRIMER_UID,
    docHash: bytes32(1),
    motivoHash: bytes32(4),
    decididoEn: EMITIDO_EN + 50,
    firma: "0xa1",
    ...cambios,
  };
}

// ---------------------------------------------------------------- operaciones del arriendo (ADR 0016)

export const CONTRATO = "5c2e8a10-7b3d-4f6a-9e1c-2d4b6f8a0c35";
export const ARRENDADOR: Direccion = "0x1111111111111111111111111111111111111111";
export const ARRENDATARIO: Direccion = "0x2222222222222222222222222222222222222222";
/** Hash que el `VerificadorFake` atribuye a los parámetros de cualquier instrucción. */
export const PARAMETROS = bytes32(0xb1);
const MES = 30 * 86_400;
export const CALENDARIO = [EMITIDO_EN, EMITIDO_EN + MES, EMITIDO_EN + 2 * MES];
export const TERMINOS: TerminosArriendo = {
  arrendador: ARRENDADOR,
  arrendatario: ARRENDATARIO,
  canon: "50000",
  deposito: "100000",
  inicio: EMITIDO_EN,
  fin: EMITIDO_EN + 3 * MES,
  periodos: 3,
  diasGracia: 5,
  multaBps: 500,
  versionPolitica: 1,
};

let correlativo = 0;
/** uuid v4 de prueba, distinto en cada llamada. */
export const uuid = (): string => `00000000-0000-4000-8000-${(++correlativo).toString(16).padStart(12, "0")}`;

export const crear = (cambios: Partial<Extract<Instruccion, { operacion: "CREAR" }>> = {}): Instruccion => ({
  operacion: "CREAR",
  terminos: TERMINOS,
  atestaciones: [bytes32(0xe001), bytes32(0xe002)],
  calendario: CALENDARIO,
  ...cambios,
});

/** Decisión del administrador sobre el arriendo `1` (firma `0xa1`). */
export function decisionArriendo(cambios: Partial<DecisionArriendo> = {}): DecisionArriendo {
  return {
    leaseId: "1",
    parametrosHash: PARAMETROS,
    motivoHash: bytes32(5),
    decididoEn: EMITIDO_EN + 30,
    firma: "0xa1",
    ...cambios,
  };
}

export function operacion(
  instruccion: Instruccion,
  cambios: Partial<Omit<SolicitudOperacion, "instruccion">> = {},
): SolicitudOperacion {
  return { id: uuid(), operacionId: uuid(), contratoId: CONTRATO, instruccion, ...cambios };
}

/** Recupera según la firma: `0xf1` es el IDP, `0xa1` el administrador, `0xbad` es ilegible y otra, un tercero. */
export class VerificadorFake implements VerificadorFirma {
  async recuperarFirmante(_: unknown, firma: Hex): Promise<Direccion> {
    return recuperar(firma);
  }

  digestResultado(): Hex {
    return DIGEST;
  }

  async recuperarRevisor({ firma }: DecisionAdministrador): Promise<Direccion> {
    return recuperar(firma);
  }

  async recuperarRevocador({ firma }: SolicitudRevocacion): Promise<Direccion> {
    return recuperar(firma);
  }

  async recuperarAutorizador(_: SolicitudOperacion, { firma }: DecisionArriendo): Promise<Direccion> {
    return recuperar(firma);
  }

  hashParametros(): Hex {
    return PARAMETROS;
  }
}

function recuperar(firma: Hex): Direccion {
  if (firma === "0xbad") throw new FirmaInvalida("firma ilegible");
  return ({ "0xf1": IDP, "0xa1": ADMIN } as Record<string, Direccion>)[firma] ?? TERCERO;
}

/** Cadena simulada: cada transacción preparada es nueva y tiene hash correlativo. */
export class LedgerFake implements Ledger {
  readonly preparadas: DatosAtestacion[] = [];
  readonly revocaciones: Hex[] = [];
  readonly difundidas: Hex[] = [];
  readonly minadas = new Map<Hex, Confirmacion>();
  /** Lo que responde `difundir`; por defecto la mina al instante con éxito. */
  difusion: Difusion = "ENVIADA";
  minarAlDifundir = true;
  revertir = false;
  simulacionRevertida = false;
  private siguiente = 1;
  /** UID que revoca cada transacción firmada; `null` si es una atestación. */
  private readonly revoca = new Map<Hex, Hex | null>();

  async prepararAtestacion(datos: DatosAtestacion): Promise<TransaccionPreparada> {
    if (this.simulacionRevertida) throw new SimulacionRevertida("AccessManagedUnauthorized");
    this.preparadas.push(datos);
    return this.firmar(null);
  }

  async prepararRevocacion(easUid: Hex): Promise<TransaccionPreparada> {
    if (this.simulacionRevertida) throw new SimulacionRevertida("AlreadyRevoked");
    this.revocaciones.push(easUid);
    return this.firmar(easUid);
  }

  private firmar(revocado: Hex | null): TransaccionPreparada {
    const n = this.siguiente++;
    this.revoca.set(bytes32(0x5000 + n), revocado);
    return { txHash: bytes32(0x7000 + n), transaccionFirmada: bytes32(0x5000 + n) };
  }

  async difundir(transaccionFirmada: Hex): Promise<Difusion> {
    this.difundidas.push(transaccionFirmada);
    if (this.difusion !== "NONCE_CONSUMIDO" && this.minarAlDifundir) {
      const txHash = bytes32(Number(BigInt(transaccionFirmada)) - 0x5000 + 0x7000);
      this.minadas.set(txHash, {
        exitosa: !this.revertir,
        bloque: 100 + this.minadas.size,
        ...(this.revertir
          ? {}
          : { easUid: this.revoca.get(transaccionFirmada) ?? bytes32(0xe000 + this.minadas.size) }),
      });
    }
    return this.difusion;
  }

  async buscarConfirmacion(txHash: Hex): Promise<Confirmacion | null> {
    return this.minadas.get(txHash) ?? null;
  }

  async esperarConfirmacion(txHash: Hex): Promise<Confirmacion | null> {
    return this.minadas.get(txHash) ?? null;
  }
}

export class RepositorioEnMemoria implements RepositorioAtestaciones {
  readonly historial: Atestacion[] = [];
  private readonly filas = new Map<string, Atestacion>();

  async buscar(documentoId: string): Promise<Atestacion | null> {
    return this.filas.get(documentoId) ?? null;
  }

  async guardar(atestacion: Atestacion): Promise<void> {
    this.filas.set(atestacion.documentoId, atestacion);
    this.historial.push(atestacion);
  }
}

export class PublicadorEnMemoria implements PublicadorResultados, PublicadorOperaciones {
  readonly publicados: ResultadoAtestacion[] = [];
  readonly operaciones: ResultadoOperacion[] = [];

  async publicar(resultado: ResultadoAtestacion): Promise<void> {
    this.publicados.push(resultado);
  }

  async publicarOperacion(resultado: ResultadoOperacion): Promise<void> {
    this.operaciones.push(resultado);
  }
}

/** `LeaseManager` simulado: mina al difundir y emite el efecto que corresponde a cada instrucción. */
export class LedgerArriendosFake implements LedgerArriendos {
  readonly preparadas: DatosOperacion[] = [];
  readonly difundidas: Hex[] = [];
  readonly minadas = new Map<Hex, ConfirmacionOperacion>();
  readonly consultas: { leaseId: string; bloque?: number }[] = [];
  difusion: Difusion = "ENVIADA";
  minarAlDifundir = true;
  revertir = false;
  /** Si no es `null`, la simulación revierte con este error del contrato. */
  simulacionRevertida: string | null = null;
  /** Lo que devuelve `consultarArriendo`. */
  arriendo: ArriendoOnChain = { estado: "VALIDADO", periodosPagados: 0, deuda: "0" };
  private siguiente = 1;
  private siguienteLease = 1;
  private readonly llamadas = new Map<Hex, DatosOperacion>();

  async prepararOperacion(datos: DatosOperacion): Promise<TransaccionPreparada> {
    if (this.simulacionRevertida) throw new SimulacionRevertida(this.simulacionRevertida);
    this.preparadas.push(datos);
    const n = this.siguiente++;
    this.llamadas.set(bytes32(0x5000 + n), datos);
    return { txHash: bytes32(0x7000 + n), transaccionFirmada: bytes32(0x5000 + n) };
  }

  async difundir(transaccionFirmada: Hex): Promise<Difusion> {
    this.difundidas.push(transaccionFirmada);
    const datos = this.llamadas.get(transaccionFirmada);
    if (datos && this.difusion !== "NONCE_CONSUMIDO" && this.minarAlDifundir) {
      const txHash = bytes32(Number(BigInt(transaccionFirmada)) - 0x5000 + 0x7000);
      const bloque = 200 + this.minadas.size;
      this.minadas.set(
        txHash,
        this.revertir
          ? { exitosa: false, bloque, efecto: {} }
          : {
              exitosa: true,
              bloque,
              ...(datos.instruccion.operacion === "CREAR" ? { leaseId: String(this.siguienteLease++) } : {}),
              efecto: efecto(datos.instruccion),
            },
      );
    }
    return this.difusion;
  }

  async buscarConfirmacion(txHash: Hex): Promise<ConfirmacionOperacion | null> {
    return this.minadas.get(txHash) ?? null;
  }

  async esperarConfirmacion(txHash: Hex): Promise<ConfirmacionOperacion | null> {
    return this.minadas.get(txHash) ?? null;
  }

  async consultarArriendo(leaseId: string, bloque?: number): Promise<ArriendoOnChain> {
    this.consultas.push({ leaseId, ...(bloque === undefined ? {} : { bloque }) });
    return this.arriendo;
  }
}

function efecto(instruccion: Instruccion): EfectoOperacion {
  switch (instruccion.operacion) {
    case "FIRMAR":
      return { firmante: ARRENDADOR };
    case "REGISTRAR_PAGO":
      return { periodo: instruccion.periodo, multa: "0" };
    case "MARCAR_MORA":
      return { periodo: instruccion.periodo };
    case "TERMINAR":
      return { aArrendador: "0", aArrendatario: TERMINOS.deposito };
    default:
      return {};
  }
}

export class RepositorioOperacionesEnMemoria implements RepositorioOperaciones {
  readonly historial: OperacionArriendo[] = [];
  private readonly filas = new Map<string, OperacionArriendo>();

  async buscar(operacionId: string): Promise<OperacionArriendo | null> {
    return this.filas.get(operacionId) ?? null;
  }

  async buscarArriendo(contratoId: string) {
    for (const o of this.filas.values()) {
      if (o.contratoId === contratoId && o.estado === "CONFIRMADA" && o.instruccion.operacion === "CREAR") {
        return { contratoId, leaseId: o.leaseId, calendario: o.instruccion.calendario };
      }
    }
    return null;
  }

  async buscarEnVuelo(contratoId: string): Promise<string | null> {
    for (const o of this.filas.values()) {
      if (o.contratoId === contratoId && o.estado === "PENDIENTE") return o.operacionId;
    }
    return null;
  }

  async guardar(operacion: OperacionArriendo): Promise<void> {
    const enVuelo = await this.buscarEnVuelo(operacion.contratoId);
    if (operacion.estado === "PENDIENTE" && enVuelo && enVuelo !== operacion.operacionId) {
      throw new OperacionEnCurso(operacion.contratoId, enVuelo);
    }
    this.filas.set(operacion.operacionId, operacion);
    this.historial.push(operacion);
  }
}
