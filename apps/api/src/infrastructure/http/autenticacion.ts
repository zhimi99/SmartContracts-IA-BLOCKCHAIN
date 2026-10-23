import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Inject,
  Injectable,
  SetMetadata,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { FastifyRequest } from "fastify";
import { NoAutenticado } from "../../domain/errores.js";
import type { Principal } from "../../domain/principal.js";
import { ServicioTokens } from "../auth/tokens.js";

const PUBLICO = "gobernanza:publico";

/** Ruta sin autenticación (verificación pública, emisión de tokens, salud). */
export const Publico = () => SetMetadata(PUBLICO, true);

export type PeticionAutenticada = FastifyRequest & { principal?: Principal };

/** Exige un JWT de Supabase o de cuenta de servicio en `Authorization: Bearer` (ADR 0004 y 0017). */
@Injectable()
export class GuardiaAutenticacion implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(ServicioTokens) private readonly tokens: ServicioTokens,
  ) {}

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const publico = this.reflector.getAllAndOverride<boolean>(PUBLICO, [
      contexto.getHandler(),
      contexto.getClass(),
    ]);
    if (publico) return true;
    const peticion = contexto.switchToHttp().getRequest<PeticionAutenticada>();
    const [esquema, token] = (peticion.headers.authorization ?? "").split(" ");
    if (esquema?.toLowerCase() !== "bearer" || !token) throw new NoAutenticado("Falta el token Bearer");
    peticion.principal = await this.tokens.verificar(token);
    return true;
  }
}

/** El principal que dejó la guardia en la petición. */
export const PrincipalActual = createParamDecorator((_: unknown, contexto: ExecutionContext): Principal => {
  const principal = contexto.switchToHttp().getRequest<PeticionAutenticada>().principal;
  if (!principal) throw new NoAutenticado("Petición sin autenticar");
  return principal;
});
