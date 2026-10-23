import { Prohibido, SolicitudInvalida } from "../domain/errores.js";
import { actor, esUsuario, type Principal } from "../domain/principal.js";
import type { Dependencias } from "./dependencias.js";
import { type EventoAuditoriaVista, vistaEventoAuditoria } from "./vistas.js";

export interface PaginaAuditoria {
  readonly items: EventoAuditoriaVista[];
  readonly nextCursor: string | null;
}

/**
 * Bitácora encadenada (ADR 0017). El administrador y el auditor la ven completa; el resto de los usuarios,
 * solo sus propias acciones (matriz de permisos).
 */
export class ListarAuditoria {
  constructor(private readonly d: Dependencias) {}

  async ejecutar(
    principal: Principal,
    consulta: { entidad?: string; cursor?: string; limit: number },
  ): Promise<PaginaAuditoria> {
    if (principal.tipo !== "usuario") throw new Prohibido("La bitácora se consulta como usuario");
    if (consulta.cursor !== undefined && !/^\d{1,18}$/.test(consulta.cursor)) {
      throw new SolicitudInvalida("Cursor inválido");
    }
    const propia = !esUsuario(principal, "ADMIN", "AUDITOR");
    const eventos = await this.d.uow.ejecutar((r) =>
      r.bitacora.listar({
        ...(consulta.entidad ? { entidad: consulta.entidad } : {}),
        ...(propia ? { actor: actor(principal) } : {}),
        ...(consulta.cursor ? { despuesDe: Number(consulta.cursor) } : {}),
        limite: consulta.limit + 1,
      }),
    );
    const pagina = eventos.slice(0, consulta.limit);
    const ultimo = pagina.at(-1);
    return {
      items: pagina.map(vistaEventoAuditoria),
      nextCursor: eventos.length > consulta.limit && ultimo ? String(ultimo.secuencia) : null,
    };
  }
}
