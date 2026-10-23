import { leerConfiguracion } from "./config.js";
import { crearApi } from "./contenedor.js";

const config = leerConfiguracion();
const api = await crearApi(config);
await api.iniciar();
await api.http.listen(config.puerto, "0.0.0.0");
api.registro.info({ puerto: config.puerto }, "API del módulo de gobernanza escuchando");

for (const senal of ["SIGINT", "SIGTERM"] as const) {
  process.once(senal, () => {
    api.detener().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
}
