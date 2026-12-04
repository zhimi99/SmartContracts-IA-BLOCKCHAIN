# Consola de demostración (`apps/web`)

Frontend para probar y mostrar todo el ecosistema de la tesis: monta el módulo React [`@gobernanza/ui`](../../packages/ui/README.md) como lo haría la plataforma BEMANI y agrega lo propio de la demo ([ADR 0025](../../docs/adr/0025-modulo-react-montable-y-consola.md)):

- ingreso con los usuarios de prueba de cada rol y cambio de rol sin volver a escribir la clave;
- el estado de la API, el motor IDP, el oráculo y Supabase, con enlaces a Blockscout y a Supabase Studio;
- un recorrido guiado del flujo: expediente → documentos validados por la IA → revisión humana → atestación EAS → contrato → firmas → activación → verificación pública. La cadena es el registro de los contratos aprobados; depósito y pagos solo con el módulo de pagos ([ADR 0030](../../docs/adr/0030-cadena-como-registro-y-pagos-como-trabajo-futuro.md)).
- **Evidencia de la tesis**: los resultados medidos de cada objetivo específico (OE2, OE3 y OE4), con su fuente y la versión en que se midieron, y la comprobación en vivo del encadenamiento de la bitácora de auditoría;
- **Así se monta en BEMANI**: una maqueta de plataforma sin React Router que monta `@gobernanza/ui` como una pantalla más y traduce los roles de BEMANI a roles de gobernanza.

La consola está publicada en modo simulado en <https://gobernanza-bemani.vercel.app> ([ADR 0027](../../docs/adr/0027-consola-en-linea.md)). El guion de la demostración para la defensa está en [`docs/demo/guion.md`](../../docs/demo/guion.md).

La consola no se integra en la plataforma: lo que se integra es `@gobernanza/ui`.

## Con la pila local

Con la [pila local](../../infra/local/README.md) levantada (Supabase, API, IDP, oráculo y la red Besu con Blockscout):

```bash
infra/local/local.sh preparar        # también genera apps/web/.env.local con la clave anon de Supabase
infra/local/local.sh iniciar
pnpm --filter @gobernanza/web dev    # http://localhost:5173
```

Ingrese con `<rol>@bemani.local` (`admin`, `arrendador`, `arrendatario` o `auditor`) y la clave `LOCAL_CLAVE_USUARIOS` de `infra/local/.env.local`. Después de entrar con un usuario de prueba, el selector «Rol de gobernanza» cambia de usuario sin pedir otra vez la clave, que queda solo en la pestaña (`sessionStorage`).

El servidor de Vite reenvía `/api`, `/idp` y `/oraculo` a los puertos de la pila (3000, 8000 y 8081), así que no hace falta CORS. Los destinos se cambian con `GOBERNANZA_API_URL`, `GOBERNANZA_IDP_URL` y `GOBERNANZA_ORACULO_URL`; para pasar por el API Gateway, use `VITE_GOBERNANZA_API_URL=https://localhost:8443` y agregue el origen a `GATEWAY_ORIGENES_CORS`. Las variables están en [`.env.example`](.env.example).

## En modo simulado

Sin la pila (o sin `VITE_SUPABASE_ANON_KEY`), elija **Simulado** en el ingreso. Un simulador de la API en el navegador responde con el mismo contrato y reproduce la IA, el oráculo y el contrato (los pagos y la mora, solo con `VITE_PAGOS_HABILITADOS=true`), con un catálogo de siete inmuebles y cuatro postulaciones con su puntaje BEMANI, y seis expedientes con su historial (contratos, pagos y bitácora con fechas pasadas; ningún listado pasa de diez registros). El estado queda en `localStorage` y se reinicia desde el ingreso.

El motor IA simulado decide por el nombre del archivo:

| El nombre contiene | Decisión |
| --- | --- |
| `fraude`, `rechazo` o `alterad` | Rechazado |
| `dudoso`, `revision` o `borroso` | Revisión humana |
| cualquier otra cosa | Aprobado y atestado |

El modo simulado sirve para mostrar la interfaz y para las pruebas de punta a punta; no reemplaza las pruebas de integración de la API ni `cliente.mjs demo`.

### Consola en línea

Vercel construye la consola desde `main` y la publica en <https://gobernanza-bemani.vercel.app> en cada fusión ([ADR 0027](../../docs/adr/0027-consola-en-linea.md)). La configuración está en [`vercel.json`](vercel.json):

- compila con `VITE_DEMO=1` (solo el modo simulado) y `VITE_ENRUTADOR=navegador` (rutas en la URL);
- devuelve `index.html` en cualquier ruta, así que cada pantalla tiene su enlace y el QR de verificación pública abre `/gobernanza/verificar/{huella}`;
- agrega las cabeceras de seguridad y `noindex`.

El QR de un documento sembrado se verifica desde cualquier dispositivo. El de un documento subido durante la demo, solo en el navegador que lo subió: el simulador no comparte estado entre visitantes.

Para probar la misma compilación en un equipo:

```bash
VITE_DEMO=1 VITE_ENRUTADOR=navegador pnpm --filter @gobernanza/web exec vite build
pnpm --filter @gobernanza/web preview    # http://localhost:4173
```

### Demo en un solo archivo

Con `VITE_DEMO=1` y sin `VITE_ENRUTADOR`, las rutas quedan en memoria y la consola funciona servida desde cualquier origen o carpeta (por ejemplo, como página privada para revisar la demo sin la pila):

```bash
VITE_DEMO=1 VITE_SIMULADOR_RETARDO_MS=1200 pnpm --filter @gobernanza/web exec vite build --base ./ --outDir dist-demo
```

## Pruebas

```bash
pnpm --filter @gobernanza/web lint
pnpm --filter @gobernanza/web build
pnpm --filter @gobernanza/web e2e    # Playwright en modo simulado: el flujo completo con cada rol
```

Las pruebas de punta a punta levantan Vite en el puerto 5174 y recorren seis casos:

- el arriendo completo con cada rol;
- la verificación pública de un documento por su huella, sin sesión y desde otro navegador;
- el rechazo de un documento adulterado y su nueva subida;
- la evidencia de la tesis y la comprobación de la bitácora;
- el historial de prueba sembrado;
- el módulo montado en una plataforma sin router.

La misma suite corre contra una consola ya publicada, sin levantar Vite:

```bash
E2E_BASE_URL=https://gobernanza-bemani.vercel.app pnpm --filter @gobernanza/web e2e
```
