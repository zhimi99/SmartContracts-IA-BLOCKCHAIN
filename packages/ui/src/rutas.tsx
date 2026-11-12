import { createContext, type ReactNode, useContext, useMemo } from "react";

export interface Rutas {
  readonly bandeja: string;
  readonly expediente: (id: string) => string;
  readonly contrato: (id: string) => string;
  readonly verificar: (huella?: string) => string;
  readonly auditoria: (entidad?: string) => string;
  readonly catalogo: string;
  readonly inmueble: (id: string) => string;
  readonly postulaciones: string;
  readonly postulacion: (id: string) => string;
  readonly verificacionManual: string;
}

export function crearRutas(base: string): Rutas {
  const raiz = base.replace(/\/+$/, "");
  return {
    bandeja: raiz || "/",
    expediente: (id) => `${raiz}/expedientes/${id}`,
    contrato: (id) => `${raiz}/contratos/${id}`,
    verificar: (huella) => `${raiz}/verificar${huella ? `/${huella}` : ""}`,
    auditoria: (entidad) => `${raiz}/auditoria${entidad ? `?entidad=${encodeURIComponent(entidad)}` : ""}`,
    catalogo: `${raiz}/catalogo`,
    inmueble: (id) => `${raiz}/catalogo/${id}`,
    postulaciones: `${raiz}/postulaciones`,
    postulacion: (id) => `${raiz}/postulaciones/${id}`,
    verificacionManual: `${raiz}/verificacion-manual`,
  };
}

const Contexto = createContext<Rutas>(crearRutas(""));

/** Rutas absolutas del módulo según dónde lo montó la plataforma anfitriona (por ejemplo `/gobernanza`). */
export function ProveedorRutas({ base, children }: { readonly base: string; readonly children: ReactNode }) {
  const rutas = useMemo(() => crearRutas(base), [base]);
  return <Contexto.Provider value={rutas}>{children}</Contexto.Provider>;
}

export const useRutas = () => useContext(Contexto);
