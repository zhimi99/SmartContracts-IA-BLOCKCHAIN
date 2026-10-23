import type { PoliticaOraculo } from "../domain/politica.js";
import type {
  Ledger,
  PublicadorResultados,
  Reloj,
  RepositorioAtestaciones,
  VerificadorFirma,
} from "../domain/puertos.js";

/** Puertos y política que comparten los casos de uso del oráculo. */
export interface DependenciasOraculo {
  readonly verificador: VerificadorFirma;
  readonly politica: PoliticaOraculo;
  readonly ledger: Ledger;
  readonly repositorio: RepositorioAtestaciones;
  readonly publicador: PublicadorResultados;
  readonly reloj: Reloj;
}
