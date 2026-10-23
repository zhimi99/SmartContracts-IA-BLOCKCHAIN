import type { PoliticaOraculo } from "../domain/politica.js";
import type {
  Ledger,
  LedgerArriendos,
  PublicadorOperaciones,
  PublicadorResultados,
  Reloj,
  RepositorioAtestaciones,
  RepositorioOperaciones,
  VerificadorFirma,
} from "../domain/puertos.js";

/** Puertos y política que comparten los casos de uso de las atestaciones. */
export interface DependenciasOraculo {
  readonly verificador: VerificadorFirma;
  readonly politica: PoliticaOraculo;
  readonly ledger: Ledger;
  readonly repositorio: RepositorioAtestaciones;
  readonly publicador: PublicadorResultados;
  readonly reloj: Reloj;
}

/** Puertos y política del caso de uso de las operaciones del arriendo (ADR 0016). */
export interface DependenciasArriendos {
  readonly verificador: VerificadorFirma;
  readonly politica: PoliticaOraculo;
  readonly ledger: LedgerArriendos;
  readonly repositorio: RepositorioOperaciones;
  readonly publicador: PublicadorOperaciones;
  readonly reloj: Reloj;
}
