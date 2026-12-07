import { ShieldCheck } from "lucide-react";

/** Emblema del módulo de gobernanza: identidad propia de la consola, sin marcas de terceros. */
export function Emblema({ tamano = "md" }: { readonly tamano?: "md" | "lg" | "xl" }) {
  const caja = { md: "size-12 rounded-lg", lg: "size-16 rounded-xl", xl: "size-20 rounded-xl" }[tamano];
  const icono = { md: "size-6", lg: "size-8", xl: "size-10" }[tamano];
  return (
    <span
      aria-hidden="true"
      className={`${caja} inline-flex shrink-0 items-center justify-center bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow-sm ring-1 ring-white/10`}
    >
      <ShieldCheck className={icono} />
    </span>
  );
}
