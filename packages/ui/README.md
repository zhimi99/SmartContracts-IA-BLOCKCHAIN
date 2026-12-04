# @gobernanza/ui

Módulo React del módulo de gobernanza, para montarlo en el frontend de la plataforma BEMANI ([ADR 0025](../../docs/adr/0025-modulo-react-montable-y-consola.md)). Trae las pantallas de cada rol: el catálogo de arriendos con las postulaciones y el puntaje BEMANI ([ADR 0028](../../docs/adr/0028-catalogo-postulaciones-y-puntaje-bemani.md)), la verificación manual del administrador, la bandeja de expedientes, el detalle con las partes, los documentos y el resultado de la IA, la revisión humana, el contrato on-chain con sus firmas (y depósito y pagos solo si la API tiene el módulo de pagos, [ADR 0030](../../docs/adr/0030-cadena-como-registro-y-pagos-como-trabajo-futuro.md)), la verificación pública por huella con QR y la bitácora de auditoría.

Habla con la API solo a través de [`@gobernanza/sdk`](../sdk/README.md), el cliente generado de `openapi.yaml`. La autorización la aplica la API: el módulo solo oculta las acciones que el rol no puede hacer.

| Rol | Qué ve y qué puede hacer |
| --- | --- |
| `ADMIN` | Todos los expedientes. Crea expedientes, invita partes, resuelve las revisiones humanas, revoca atestaciones, activa contratos, decide solicitudes y termina contratos; con el módulo de pagos, también confirma el depósito y registra pagos. |
| `ARRENDADOR` | Sus expedientes. Crea expedientes, invita partes, sube sus documentos, genera y firma el contrato y pide la terminación; con el módulo de pagos, informa pagos. |
| `ARRENDATARIO` | Los expedientes en que es parte. Sube sus documentos, firma y pide la terminación; con el módulo de pagos, informa pagos. |
| `AUDITOR` | Todos los expedientes y la bitácora con su cadena de hashes, en solo lectura. |

## Montarlo en la plataforma

1. Instale el paquete y el SDK de la misma versión. Los dos `.tgz` van adjuntos a cada [GitHub Release](https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/releases).

   ```bash
   pnpm add ./gobernanza-sdk-X.Y.Z.tgz ./gobernanza-ui-X.Y.Z.tgz
   ```

   Requiere `react` y `react-dom` 19 y `react-router` 7 (dependencias *peer*).

2. Monte el módulo bajo una ruta con comodín. La plataforma le entrega la URL de la API (o del API Gateway), el JWT de Supabase y el usuario con su rol (`app_metadata.gobernanza_role`, [ADR 0004](../../docs/adr/0004-autenticacion-supabase.md)):

   ```tsx
   import { ModuloGobernanza, type RolGobernanza } from "@gobernanza/ui";
   import { Route } from "react-router";
   import { supabase } from "./supabase";

   <Route
     path="/gobernanza/*"
     element={
       <ModuloGobernanza
         api={{
           baseUrl: import.meta.env.VITE_GOBERNANZA_API_URL, // p. ej. https://gateway.bemani.ec
           obtenerToken: async () => (await supabase.auth.getSession()).data.session?.access_token ?? "",
         }}
         usuario={{ id: sesion.user.id, rol: sesion.user.app_metadata.gobernanza_role as RolGobernanza, nombre: sesion.user.email }}
         exploradorUrl="https://blockscout.bemani.ec/"
         directorio={buscarUsuarios} // opcional: (texto) => Promise<{ id, etiqueta, rolSugerido? }[]>
         navegacion={false}          // opcional: si el menú de la plataforma ya enlaza las rutas
       />
     }
   />;
   ```

   Las rutas internas son `/gobernanza` (bandeja), `/gobernanza/catalogo`, `/gobernanza/catalogo/:id`, `/gobernanza/postulaciones`, `/gobernanza/postulaciones/:id`, `/gobernanza/verificacion-manual`, `/gobernanza/expedientes/:id`, `/gobernanza/contratos/:id`, `/gobernanza/verificar/:huella` y `/gobernanza/auditoria`. `crearRutas("/gobernanza")` las arma para el menú de la plataforma.

3. Monte la verificación pública fuera de la sesión: es el destino del QR de cada documento atestado y `GET /v1/verificar/{hash}` no pide token.

   ```tsx
   <Route
     path="/gobernanza/verificar/*"
     element={
       <ProveedorGobernanza api={{ baseUrl, obtenerToken: () => "" }} usuario={{ id: "", rol: null }}>
         <ProveedorRutas base="/gobernanza">
           <Routes>
             <Route path=":huella?" element={<Verificacion />} />
           </Routes>
         </ProveedorRutas>
       </ProveedorGobernanza>
     }
   />
   ```

4. Agregue las clases del módulo a Tailwind v4, en la hoja principal de la plataforma:

   ```css
   @import "tailwindcss";
   @source "../node_modules/@gobernanza/ui/src";
   ```

5. Agregue el origen de la plataforma a `GATEWAY_ORIGENES_CORS` del [API Gateway](../../infra/gateway/README.md). En desarrollo, un proxy de Vite hacia la API evita el CORS, como en [`apps/web`](../../apps/web/README.md).

Las vistas (`Bandeja`, `DetalleExpediente`, `DetalleContrato`, `Verificacion`, `Auditoria`), los componentes (`ResultadoIa`, `LineaContrato`, `QrHuella` y las insignias de estado) y los *hooks* de datos (`useExpedientes`, `useSubirDocumento`, `useFirmarContrato`…) también se exportan sueltos, dentro de un `ProveedorGobernanza`.

### En una plataforma sin React Router

BEMANI elige cada pantalla con un estado y un `switch`, sin rutas con URL. El módulo entra como un caso más, con su propio `MemoryRouter`; `react-router` 7 se instala solo para él:

```tsx
case "gobernanza":
  return (
    <MemoryRouter initialEntries={["/gobernanza"]}>
      <Routes>
        <Route path="/gobernanza/*" element={<ModuloGobernanza api={api} usuario={usuario} />} />
      </Routes>
    </MemoryRouter>
  );
```

- Deje `navegacion` en `true`: el menú de la plataforma no puede enlazar las rutas internas.
- Monte el módulo con una `key` por usuario, para que su caché empiece de cero al cambiar de sesión.
- La verificación pública del QR sí necesita una URL real: sirva `/gobernanza/verificar/*` con la reescritura a `index.html` de su hosting y detecte esa ruta antes de la pantalla de ingreso.
- La consola [`apps/web`](../../apps/web/README.md) lo muestra funcionando en la página «Así se monta en BEMANI», con la traducción de los roles de la plataforma.

## Cómo trabaja

- **Operaciones asíncronas.** La validación de la IA, las atestaciones y las operaciones del contrato responden 202 y terminan en el oráculo. Mientras un recurso está en curso, y durante 2 minutos después de cada acción, el módulo vuelve a consultarlo cada 2 s (`intervaloSeguimientoMs`).
- **Idempotencia.** Cada `POST` lleva una `Idempotency-Key` nueva, y TanStack Query no reintenta las mutaciones.
- **Errores.** Los Problem Details (RFC 9457) se muestran en español, con los campos inválidos, el tiempo de espera de un 429 y la caída de la red.
- **Estado aislado.** El módulo crea su propio `QueryClient`, así que no se mezcla con el de la plataforma.
- **Privacidad.** El nombre del usuario solo se muestra; a la API viajan los ids. La interfaz recuerda en cada formulario que on-chain viaja solo el hash ([ADR 0005](../../docs/adr/0005-datos-personales-off-chain.md)).

## Desarrollo

```bash
pnpm --filter @gobernanza/sdk build        # el módulo compila contra los tipos del SDK
pnpm --filter @gobernanza/ui test          # componentes con Testing Library sobre jsdom y una API falsa
pnpm --filter @gobernanza/ui test:cobertura
pnpm --filter @gobernanza/ui build         # dist/ con los tipos
```

Para verlo funcionando, use la consola de demostración [`apps/web`](../../apps/web/README.md).
