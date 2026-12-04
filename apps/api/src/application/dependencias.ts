import type { Hex } from "../domain/modelos.js";
import type {
  Almacen,
  Cifrador,
  ClienteWebhooks,
  ColaEntregas,
  Custodia,
  FirmasEip712,
  GeneradorIds,
  Huellas,
  MotorIdp,
  ProveedorClaves,
  Reloj,
  UnidadDeTrabajo,
} from "../domain/puertos.js";

export interface Opciones {
  /** Las decisiones del administrador exigen un JWT con `aal2` (ADR 0018). */
  readonly exigirMfaAdmin: boolean;
  /** Se aceptan URL `http` para webhooks (solo desarrollo). */
  readonly webhooksHttp: boolean;
  /** Proxy del `LeaseManager`: dominio EIP-712 de las firmas de las partes. Sin él no se puede firmar. */
  readonly leaseManager?: Hex;
  /** Explorador de bloques para los enlaces `explorerUrl` del contrato. */
  readonly exploradorUrl?: string;
  /**
   * Módulo de pagos (ADR 0030): pagos del canon, mora y multas. Apagado por defecto: la cadena registra solo los
   * documentos validados y el ciclo de vida de cada contrato aprobado.
   */
  readonly pagosHabilitados?: boolean;
}

export interface Dependencias {
  readonly uow: UnidadDeTrabajo;
  readonly almacen: Almacen;
  readonly claves: ProveedorClaves;
  readonly cifrador: Cifrador;
  readonly huellas: Huellas;
  readonly idp: MotorIdp;
  readonly custodia: Custodia;
  readonly firmas: FirmasEip712;
  readonly webhooks: ClienteWebhooks;
  readonly entregas: ColaEntregas;
  readonly reloj: Reloj;
  readonly ids: GeneradorIds;
  readonly opciones: Opciones;
}
