# @gobernanza/sdk: SDK TypeScript para la plataforma existente

Cliente tipado de la API v1 del módulo de gobernanza. Lo consumen el frontend React + Vite y el backend Next.js de la plataforma.

Los tipos se generan desde [`packages/api-contract/openapi.yaml`](../api-contract/openapi.yaml), la fuente de verdad de la API, así que cada ruta, parámetro y cuerpo coincide con el contrato publicado. El SDK incluye además:

- el token de las cuentas de servicio (*client credentials*);
- el verificador de firmas de webhook (HMAC-SHA256 con Web Crypto);
- los errores RFC 9457 como excepciones tipadas.

| Pieza | Para qué | Dónde se usa |
| --- | --- | --- |
| `crearCliente` + `exigir` | Llamar a la API con rutas y cuerpos tipados | Frontend y backend |
| `credencialesDeCliente` | Token de cuenta de servicio con caché y renovación | Solo backend |
| `verificarWebhook` | Validar `X-Gobernanza-Signature` y leer el evento | Backend (Node o Edge) |
| `ErrorApi`, `ErrorOauth`, `ErrorFirmaWebhook` | Errores con el problema RFC 9457 o el código OAuth | Frontend y backend |
| `Contrato`, `Pago`, `EventoWebhook`, … | Tipos del dominio para el resto del código | Frontend y backend |

## Instalación

Cada GitHub Release del módulo adjunta el paquete `gobernanza-sdk-X.Y.Z.tgz`, con la misma versión que el módulo. Para instalarlo:

1. Descargue el `.tgz` del release (el repositorio es privado, así que se necesita acceso).
2. Guárdelo en el repositorio de la plataforma, por ejemplo en `vendor/`.
3. Instálelo:

```bash
pnpm add ./vendor/gobernanza-sdk-0.7.0.tgz
```

Requisitos:

- `fetch` y Web Crypto nativos: Node 22, navegadores actuales o el runtime Edge de Next.js;
- TypeScript 5.0 o posterior, con cualquier `moduleResolution` moderno (`bundler`, `node16` o `nodenext`);
- única dependencia en tiempo de ejecución: `openapi-fetch`.

## Uso en el frontend (usuario con sesión de Supabase)

```ts
import { crearCliente, exigir, nuevaClaveIdempotencia } from "@gobernanza/sdk";
import { supabase } from "./supabase";

export const gobernanza = crearCliente({
  baseUrl: import.meta.env.VITE_GOBERNANZA_URL,
  // Se llama antes de cada petición: siempre viaja el JWT vigente.
  token: async () => (await supabase.auth.getSession()).data.session?.access_token ?? "",
});

const contrato = await exigir(
  gobernanza.GET("/v1/contratos/{contratoId}", { params: { path: { contratoId } } }),
);

// Todo POST lleva Idempotency-Key. Cree la clave una vez por acción del usuario y reutilícela al reintentar.
const clave = nuevaClaveIdempotencia();
await exigir(
  gobernanza.POST("/v1/contratos/{contratoId}/pagos", {
    params: { path: { contratoId }, header: { "Idempotency-Key": clave } },
    body: { periodo: "2027-01", monto: { monto: "450.00", moneda: "USD" }, fechaPago: "2027-01-05" },
  }),
);
```

Los montos viajan como texto decimal (`"450.00"`) para no perder precisión. Las operaciones on-chain responden `202` y su desenlace llega por webhook. También se puede consultar de nuevo el recurso, por ejemplo con `GET /v1/contratos/{contratoId}`.

## Uso en el backend (cuenta de servicio)

```ts
import { crearCliente, credencialesDeCliente, exigir, nuevaClaveIdempotencia } from "@gobernanza/sdk";

const baseUrl = process.env.GOBERNANZA_URL!;
export const gobernanza = crearCliente({
  baseUrl,
  token: credencialesDeCliente({
    baseUrl,
    clienteId: process.env.GOBERNANZA_CLIENTE_ID!,
    secreto: process.env.GOBERNANZA_SECRETO!,
  }),
});

const expediente = await exigir(
  gobernanza.POST("/v1/expedientes", {
    params: { header: { "Idempotency-Key": nuevaClaveIdempotencia() } },
    body: { externalPropertyId: "inmueble-123" },
  }),
);
```

`credencialesDeCliente` funciona así:

- pide el token a `POST /v1/oauth/token` con `Authorization: Basic`;
- lo guarda hasta un minuto antes de que venza (el token dura 15 minutos);
- comparte la petición entre llamadas simultáneas;
- si falla, lanza `ErrorOauth` con el código de RFC 6749 (`invalid_client`, `invalid_scope`, …).

Nunca lo use en el navegador, porque expondría el secreto de la cuenta.

## Errores

`exigir` devuelve el dato de la respuesta exitosa o lanza `ErrorApi`:

```ts
import { ErrorApi } from "@gobernanza/sdk";

try {
  await exigir(gobernanza.POST("/v1/solicitudes/{solicitudId}/decision", { ... }));
} catch (error) {
  if (error instanceof ErrorApi && error.status === 409) {
    // error.detalle explica el conflicto, por ejemplo "Los períodos se registran en orden: el siguiente es 2027-02"
  }
  throw error;
}
```

`ErrorApi` expone `status`, `tipo`, `titulo`, `detalle`, `errores` (qué parte de la petición no cumple el contrato) e `instancia`, además del `problema` completo. Sin `exigir`, cada método devuelve `{ data, error, response }` como [openapi-fetch](https://openapi-ts.dev/openapi-fetch/).

El API Gateway responde 429 cuando un cliente excede su límite de peticiones, y 503 mientras el cortacircuitos protege a la API ([ADR 0020](../../docs/adr/0020-api-gateway-y-pruebas.md)). En ambos casos, `reintentarEnSegundos` trae la espera de `Retry-After`. Para reintentar un `POST`, reutiliza la misma `Idempotency-Key`:

```ts
if (error instanceof ErrorApi && error.status === 429 && error.reintentarEnSegundos !== undefined) {
  await new Promise((r) => setTimeout(r, error.reintentarEnSegundos! * 1000));
  // reintentar con la misma Idempotency-Key
}
```

## Webhooks

La API firma cada entrega con `X-Gobernanza-Signature: t=<unix>,v1=<HMAC-SHA256(secreto, "t.cuerpo")>`. El secreto se recibe una sola vez, al crear la suscripción con `POST /v1/webhooks`.

Ejemplo con un *route handler* de Next.js (App Router):

```ts
import { CABECERA_FIRMA, ErrorFirmaWebhook, verificarWebhook } from "@gobernanza/sdk";

export async function POST(request: Request) {
  try {
    const evento = await verificarWebhook({
      cuerpo: await request.text(), // el cuerpo tal como llegó: no usar request.json()
      firma: request.headers.get(CABECERA_FIRMA),
      secreto: process.env.GOBERNANZA_WEBHOOK_SECRETO!,
    });
    // evento.id es la clave de idempotencia: la API reintenta la entrega hasta unas 23 horas.
    await procesar(evento);
    return new Response(null, { status: 200 });
  } catch (error) {
    if (error instanceof ErrorFirmaWebhook) return new Response(error.message, { status: 400 });
    throw error;
  }
}
```

Comportamiento del verificador:

- rechaza firmas con más de 5 minutos de diferencia con el reloj local (`toleranciaSegundos`), lo que protege de repeticiones;
- acepta varias firmas `v1` para rotar el secreto sin cortar entregas;
- compara en tiempo constante, con `crypto.subtle.verify`.

## Desarrollo

Comandos:

```bash
pnpm --filter @gobernanza/sdk generar            # regenera src/generado/api.ts desde openapi.yaml
pnpm --filter @gobernanza/sdk generar:verificar  # falla si los tipos guardados no coinciden (CI)
pnpm --filter @gobernanza/sdk test:cobertura
pnpm --filter @gobernanza/sdk build
```

Notas:

- Todo cambio de endpoint empieza en `openapi.yaml`. Después se regenera `src/generado/api.ts` y se confirma junto con el cambio; CI comprueba que no se desalineen.
- El SDK compila con TypeScript 5.9, mientras el resto del monorepo usa TypeScript 7. Hay dos motivos: el generador `openapi-typescript` necesita la API de compilador de TypeScript 5, que TypeScript 7 ya no expone en JavaScript, y así los `.d.ts` publicados quedan comprobados con la versión que usa la plataforma (ADR 0019).
- `pnpm version:preparar X.Y.Z` actualiza también la versión de este paquete, y el workflow de publicación lo adjunta al GitHub Release.
