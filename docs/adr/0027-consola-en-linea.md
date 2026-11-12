# ADR 0027: Consola de demostración publicada en línea con despliegue continuo

- Estado: Aceptada
- Fecha: 2026-11-12
- Relacionada con: la [ADR 0025](0025-modulo-react-montable-y-consola.md) (consola de demostración y modo simulado), la [ADR 0005](0005-datos-personales-fuera-de-la-cadena.md) (datos personales) y la [ADR 0013](0013-versionado-y-publicacion.md) (versionado y publicación)

## Contexto

La consola `apps/web` es el demostrador principal de la tesis. Hasta la 0.15.1 se podía mostrar de dos formas:

- con la pila local, que necesita Docker, la red Besu y el motor IDP en el equipo de quien la muestra;
- como demo estática (`VITE_DEMO=1`) en un solo archivo, con rutas en memoria.

Ninguna sirve para que el tribunal o un cliente abran la consola por su cuenta. La demo estática tiene además tres límites:

- sin rutas en la URL, el botón «atrás» sale de la consola y no hay enlaces directos a una pantalla;
- el QR de verificación pública apunta a `/gobernanza/verificar/{huella}`, que no existe en una página de un solo archivo;
- la pantalla de inicio enlaza a Blockscout y a Supabase Studio en `127.0.0.1`.

## Decisión

1. **La consola se publica en línea en modo simulado.**
   - Dirección: <https://gobernanza-bemani.vercel.app>.
   - Es un sitio estático: no hay API, base de datos ni red Besu detrás. El simulador de la API corre en el navegador (ADR 0025) y su estado queda en el `localStorage` de cada visitante.
   - Solo usa datos sintéticos. No se publican secretos ni datos personales (ADR 0005).
2. **Vercel la construye desde `main`.**
   - El proyecto `gobernanza-bemani` de Vercel está conectado al repositorio. Cada fusión en `main` publica la versión nueva en la misma dirección, así que la consola en línea coincide con el último release.
   - Las ramas y los PR no se despliegan.
   - La configuración vive en [`apps/web/vercel.json`](../../apps/web/vercel.json): instala solo la consola y sus paquetes del monorepo, compila con `VITE_DEMO=1` y `VITE_ENRUTADOR=navegador`, y no publica mapas de fuente.
3. **Rutas en la URL.** `VITE_ENRUTADOR` elige entre `navegador` y `memoria`. La demo en línea usa `navegador`, y Vercel devuelve `index.html` en cualquier ruta que no sea un archivo. La demo de un solo archivo sigue con `memoria`.
4. **El QR de verificación pública funciona desde otro dispositivo.**
   - La huella de los documentos sembrados se calcula del inmueble, el tipo y el rol, así que es la misma en todos los navegadores.
   - La verificación pública siembra los datos de partida si el navegador aún no los tiene.
   - Un documento subido durante la demo solo se verifica en el navegador que lo subió, porque el simulador no comparte estado entre visitantes.
5. **En modo simulado no hay enlaces a la pila local.** La pantalla de inicio oculta Blockscout y Supabase Studio, y los hashes de transacción se muestran sin enlace.
6. **Cabeceras de seguridad.** El sitio responde con una política de contenido (CSP) que solo admite sus propios scripts, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` y `X-Robots-Tag: noindex`, para que los buscadores no indexen una demo con datos de ejemplo.
7. **La suite de punta a punta corre contra el sitio publicado.** Con `E2E_BASE_URL`, Playwright usa esa dirección en lugar de levantar Vite.

## Alternativas descartadas

- **GitHub Pages.** No permite cabeceras propias, y las rutas de una aplicación de una sola página necesitan el truco de `404.html`. En un repositorio privado exige un plan de pago.
- **Publicar la pila completa** (API, oráculo, IDP y Besu) en la nube. Es el despliegue de producción del módulo, con costo mensual y operación propia. Queda como trabajo futuro; la pila real se demuestra en local ([`infra/local`](../../infra/local/README.md)).
- **Subir a Vercel una compilación hecha fuera** (CLI o GitHub Actions con un token). Agrega un secreto al repositorio y un paso propio de publicación. La conexión con Git no necesita ninguno de los dos.
- **Desplegar también las ramas.** Cada PR tendría un chequeo más y una dirección protegida que nadie revisa. La revisión previa se hace con la suite e2e del CI.

## Consecuencias

- Cualquiera con el enlace puede recorrer el flujo completo sin instalar nada. Cada visitante ve sus propios datos y puede reiniciarlos desde el ingreso.
- La demo en línea no prueba la IA, el oráculo ni los contratos reales: eso lo hacen las pruebas de cada componente, la pila local y las cifras de la página «Evidencia de la tesis».
- Una fusión en `main` cambia el sitio público sin otro paso. El CI en verde es la única compuerta, y la suite e2e se puede repetir contra el sitio con `E2E_BASE_URL`.
- El proyecto de Vercel está en la cuenta personal del autor (plan gratuito). Mover la consola a un dominio propio de Smartuz o de BEMANI solo requiere agregar el dominio al proyecto.
- La clave del `localStorage` del simulador pasa a `gobernanza.simulador.v3`: un navegador con datos anteriores vuelve a sembrar.
