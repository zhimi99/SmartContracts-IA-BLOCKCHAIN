/** Repite `consulta` hasta que devuelve un valor, o falla al cabo de `ms`. */
export async function hasta<T>(
  consulta: () => Promise<T | undefined | null | false>,
  {
    ms = 20_000,
    cada = 50,
    descripcion = "la condición",
  }: { ms?: number | undefined; cada?: number; descripcion?: string } = {},
): Promise<T> {
  const limite = Date.now() + ms;
  for (;;) {
    const valor = await consulta();
    if (valor !== undefined && valor !== null && valor !== false) return valor;
    if (Date.now() > limite) throw new Error(`Se agotó la espera de ${descripcion}`);
    await new Promise((listo) => setTimeout(listo, cada));
  }
}
