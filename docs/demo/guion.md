# Guion de la demostración (5 a 7 minutos)

Guion para mostrar el módulo de gobernanza en la defensa de la tesis con la consola [`apps/web`](../../apps/web/README.md). Recorre los tres desenlaces de la IA (aprobado, revisión humana y fraude), el contrato on-chain y la evidencia medida de cada objetivo específico.

## Antes de empezar

| Qué | Cómo |
| --- | --- |
| Dónde | La consola en línea, <https://gobernanza-bemani.vercel.app> (modo simulado, [ADR 0027](../adr/0027-consola-en-linea.md)), o en el equipo con `pnpm --filter @gobernanza/web dev` |
| Modo | **Simulado** para una demo sin riesgos (no depende de la red ni de la pila). **Pila local** si se quiere mostrar Besu, Blockscout y el motor IDP reales ([`infra/local`](../../infra/local/README.md)) |
| Estado limpio | En el ingreso, «Reiniciar los datos simulados». Al entrar, la consola siembra seis inmuebles con historial: `bemani-torre-a-101` (arriendo activo con un pago), `bemani-torre-b-204` (rol de pagos en revisión humana), `bemani-torre-c-305` (arriendo en mora, con una multa), `bemani-torre-a-402` (arriendo terminado), `bemani-torre-d-110` (aprobado, listo para generar el contrato) y `bemani-casa-12` (una cédula rechazada por la IA). La bitácora trae diez hitos con fechas pasadas |
| Archivos | Tres PDF cualesquiera, renombrados `rol-de-pagos.pdf`, `cedula-borrosa.pdf` y `cedula-alterada.pdf`. En modo simulado la IA decide por el nombre: `alterad`, `fraude` o `rechazo` → rechazo; `borroso`, `dudoso` o `revision` → revisión humana; el resto → aprobado |
| Pantalla | Navegador a 1440 px de ancho, con la barra lateral visible |

## Recorrido

| Min | Rol | Qué hacer | Qué decir |
| --- | --- | --- | --- |
| 0:00 | Administrador | Abrir **Ecosistema** | El problema: validar arriendos con documentos falsificables y sin trazabilidad. La solución tiene tres piezas: IA (OE2), contratos en Besu (OE3) y un oráculo con API y gateway (OE4). Datos personales fuera de la cadena (ADR 0005) |
| 0:45 | Arrendador | **Expedientes → Nuevo expediente** (`bemani-demo-1`), invitar al arrendatario y subir su cédula y el certificado de propiedad | La plataforma solo entrega ids; el módulo crea el expediente y cifra cada archivo. On-chain solo viaja una huella con sal |
| 1:45 | Arrendatario | Subir `rol-de-pagos.pdf` y luego `cedula-alterada.pdf`; abrir **Resultado IA** del rechazado | Caso de **fraude**: la IA lo rechaza y explica por qué. La parte puede subir otro documento; nada llega a la cadena |
| 2:45 | Arrendatario | Volver a subir la cédula con el nombre `cedula-borrosa.pdf` | Caso **dudoso**: la IA no decide sola y lo manda a revisión humana |
| 3:15 | Administrador | **Resolver revisión → Aprobar y atestar** con un motivo de al menos 10 caracteres, sin datos personales | La decisión humana se firma con EIP-712 y el oráculo la atesta en EAS. El motivo queda en la bitácora; on-chain solo su hash |
| 3:45 | Arrendador | Con el expediente aprobado, **Generar contrato**; firmar | El oráculo registra el contrato en el `LeaseManager` |
| 4:15 | Arrendatario, luego Administrador | **Firmar contrato**; el administrador **Confirmar depósito y activar** | Ambas firmas con cuentas custodiadas; el arriendo queda ACTIVO on-chain |
| 4:45 | Cualquiera | En un documento, **QR → Abrir la verificación** | Cualquier tercero (un guardia, un banco) verifica el documento por su huella sin ver datos personales |
| 5:15 | Auditor | **Evidencia de la tesis** | La bitácora se comprueba en vivo. Luego, las cifras medidas por objetivo, con su fuente, incluida la limitación reconocida: el 69,2 % de fraudes detectados de punta a punta |
| 6:00 | Administrador | **Así se monta en BEMANI → Arriendos con IA**; cambiar el usuario a «Guardia de seguridad» y a «Arrendatario» | Integrabilidad: la plataforma real no usa rutas con URL y el módulo entra como una pantalla más. Cada rol de BEMANI se traduce a un rol de gobernanza; el guardia no tiene acceso |
| 6:45 | | Cierre | Trabajo futuro: piloto con documentos reales, hosting del módulo e integración con el backend de BEMANI por API y webhooks |

## Si algo falla

- **Un paso asíncrono tarda** (IA u oráculo): la vista se actualiza sola cada 2 s. En modo simulado, `VITE_SIMULADOR_RETARDO_MS` acorta la espera.
- **El rol no cambia en la pila local**: entrar de nuevo con `<rol>@bemani.local`; la clave se guarda solo en la pestaña.
- **Sin red**: el modo simulado y la demo estática (`VITE_DEMO=1`) funcionan sin conexión una vez cargados. Si la consola en línea no abre, la misma demo corre en el equipo con `pnpm --filter @gobernanza/web dev`.
