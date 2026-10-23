import { FirmaInvalida, SimulacionRevertida } from "../../src/domain/errores.js";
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
  DatosAtestacion,
  Difusion,
  Ledger,
  PublicadorResultados,
  RepositorioAtestaciones,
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

export class PublicadorEnMemoria implements PublicadorResultados {
  readonly publicados: ResultadoAtestacion[] = [];

  async publicar(resultado: ResultadoAtestacion): Promise<void> {
    this.publicados.push(resultado);
  }
}
