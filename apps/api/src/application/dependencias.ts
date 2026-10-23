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
