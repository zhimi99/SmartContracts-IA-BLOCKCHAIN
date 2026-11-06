# ADR 0025: Módulo React montable en la plataforma y consola de demostración

- Estado: Aceptada
- Fecha: 2026-11-06
- Relacionada con: la [ADR 0003](0003-arquitectura-hexagonal.md) (API-first), la [ADR 0017](0017-api-de-integracion.md) (API de integración), la [ADR 0019](0019-contratos-y-pagos-en-la-api.md) (SDK generado del contrato) y la [ADR 0020](0020-api-gateway-y-pruebas.md) (CORS en el gateway)

## Contexto

Hasta la 0.12.1 el módulo se probaba con la API, el SDK y `infra/local/cliente.mjs demo`, sin interfaz. Para la defensa y para la integración hacen falta dos cosas:

- **Mostrar el ecosistema completo**: el expediente con sus partes, la validación de la IA (decisión, score y hallazgos), la revisión humana del administrador, la atestación EAS, el contrato on-chain con sus firmas, el depósito y los pagos, la verificación pública por huella y la bitácora, con enlaces a Blockscout.
- **Montarlo después en el frontend existente de BEMANI** (React + TypeScript + Vite + Tailwind + Lucide, con Supabase Auth), sin reescribirlo y sin que la plataforma tenga lógica del dominio.

Hay además tres restricciones:

- La API no tenía cómo listar expedientes: la plataforma guardaba los ids que creaba. Una bandeja por rol necesita un listado.
- La pila local exige Docker, Besu y el IDP. Para una demostración rápida, o para probar la interfaz en el CI, conviene poder recorrer el flujo sin ella.
- El navegador llama a la API desde otro origen (`http://localhost:5173`).

## Decisión

1. **Un paquete React montable, `@gobernanza/ui`** (`packages/ui`), separado de la aplicación que lo muestra.
   - Expone `<ModuloGobernanza>`, que se monta bajo cualquier ruta de la plataforma (`/gobernanza/*`), y también las vistas sueltas (`Bandeja`, `DetalleExpediente`, `DetalleContrato`, `Verificacion`, `Auditoria`), los componentes y los *hooks* de datos.
   - La plataforma le entrega tres cosas: la URL de la API, una función que devuelve el JWT de Supabase del usuario y el usuario con su rol (`app_metadata.gobernanza_role`, ADR 0004). Opcionalmente, la URL de Blockscout y un directorio de usuarios para invitar partes.
   - Consume la API **solo con `@gobernanza/sdk`**, el cliente generado de `openapi.yaml`. Ni la regla de negocio ni la autorización viven en la interfaz: la API las aplica y la interfaz solo oculta lo que el rol no puede hacer.
   - Cada `POST` lleva su `Idempotency-Key`. Las operaciones asíncronas (202) se siguen consultando la API cada 2 s mientras el recurso está en curso y durante 2 minutos después de cada acción, porque el resultado llega por el oráculo.
   - Trae su propio `QueryClient` de TanStack Query, así que no choca con el estado de la plataforma. Usa React 19 y React Router 7 como dependencias *peer* y Tailwind v4 con las clases en el código fuente; la plataforma agrega `@source` al paquete.
   - Se publica con cada versión junto con el SDK, como `.tgz` adjunto al GitHub Release ([ADR 0013](0013-versionado-y-publicacion.md)).
2. **Una consola de demostración, `apps/web`**, que monta el módulo como lo haría BEMANI y agrega lo propio de la demo: ingreso con los usuarios de prueba, cambio de rol, estado de los servicios y un recorrido guiado. No forma parte de lo que se integra.
3. **Dos modos en la consola.**
   - **Pila local**: Supabase Auth local (`<rol>@bemani.local`) y la API real. `infra/local/local.sh preparar` genera `apps/web/.env.local` con la URL y la clave pública (anon) de Supabase.
   - **Simulado**: un simulador de la API en el navegador, con el mismo contrato, que reproduce la IA (decide por el nombre del archivo), el oráculo, el contrato y la mora. Persiste su estado y sus tareas pendientes en `localStorage`. Sirve para mostrar el flujo sin infraestructura y para las pruebas de punta a punta con Playwright en el CI. No reemplaza a las pruebas de integración de la API.
4. **Bandeja de expedientes en la API: `GET /v1/expedientes`**, contrato primero.
   - Paginación por cursor (`creadoEn` y `id` descendentes, con índice) y filtros por estado e inmueble.
   - El alcance sale del dominio (`alcanceDeListado`): el administrador y el auditor ven todos; un usuario, los que creó y aquellos en que es parte; una cuenta de servicio, los que creó.
   - Cada fila es un resumen (`ResumenExpediente`) con las partes, el conteo de documentos por estado y el id del contrato, sin los documentos.
   - Además, `Documento` expone `parteId` para agrupar los documentos por parte. Los dos cambios son aditivos y no rompen el contrato v1.
5. **Sin CORS en desarrollo, CORS en el gateway en producción.** En desarrollo, el servidor de Vite reenvía `/api`, `/idp` y `/oraculo` a los servicios locales, así que el navegador ve un solo origen. Detrás del API Gateway, el origen de la plataforma va en `GATEWAY_ORIGENES_CORS` (ADR 0020). La API no agrega CORS por su cuenta.

## Consecuencias

- La plataforma integra el módulo con una ruta y una dependencia, y sigue dueña de su sesión, su menú y su diseño. Las pantallas se actualizan junto con la API, porque comparten el SDK generado.
- La verificación pública (`/gobernanza/verificar/:huella`) se monta sin sesión: es el destino del QR de cada documento atestado.
- El simulador duplica parte de la lógica de la API (estados, política v1, mora). Si la API cambia una regla, el simulador puede quedar atrás sin que falle nada. Por eso solo se usa para la demo y para probar la interfaz, y el flujo real lo prueban las pruebas de integración de la API y `cliente.mjs demo`.
- El paquete compila contra los tipos publicados del SDK: en el CI el SDK se construye antes que el módulo.
- El módulo usa Tailwind v4. Si la plataforma usa otra versión de Tailwind, conviene montar sus estilos aparte o generar una hoja propia del módulo; queda como trabajo futuro si hace falta.

## Alternativas consideradas

- **Construir las pantallas directamente en el frontend de BEMANI.** Ata la demo a ese repositorio y obliga a montar toda la plataforma para probar el módulo. El paquete se puede probar solo y montar después.
- **Microfrontend con Module Federation o un *web component*.** Aísla mejor el despliegue, pero agrega una pieza de infraestructura y duplica React. La plataforma ya usa React y Vite, así que un paquete con dependencias *peer* es más simple.
- **Filtrar los expedientes en la interfaz.** Exigiría que la plataforma guardara los ids y expondría el alcance a la interfaz. El alcance es una regla de autorización y va en el dominio.
- **Habilitar CORS en la API.** Duplica la política del gateway y la deja en dos lugares.
