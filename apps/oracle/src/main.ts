import { leerConfiguracion } from "./config.js";
import { crearOraculo } from "./contenedor.js";

const oraculo = await crearOraculo(leerConfiguracion());
await oraculo.iniciar();

for (const senal of ["SIGINT", "SIGTERM"] as const) {
  process.once(senal, () => {
    oraculo.detener().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
}
