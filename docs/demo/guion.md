# Guion de la demostración (7 a 9 minutos)

Guion para mostrar el módulo de gobernanza en la defensa de la tesis con la consola [`apps/web`](../../apps/web/README.md). Recorre el catálogo con el puntaje BEMANI, los tres desenlaces de la IA (aprobado, revisión humana y fraude), el contrato on-chain y la evidencia medida de cada objetivo específico.

## Antes de empezar

| Qué | Cómo |
| --- | --- |
| Dónde | La consola en línea, <https://gobernanza-bemani.vercel.app> (modo simulado, [ADR 0027](../adr/0027-consola-en-linea.md)), o en el equipo con `pnpm --filter @gobernanza/web dev` |
| Modo | **Simulado** para una demo sin riesgos (no depende de la red ni de la pila). **Pila local** si se quiere mostrar Besu, Blockscout y el motor IDP reales ([`infra/local`](../../infra/local/README.md)) |
| Estado limpio | En el ingreso, «Reiniciar los datos simulados». Al entrar, la consola siembra el catálogo (siete inmuebles de cuatro arrendadores y cuatro postulaciones: una recomendada, una con el rol de pagos en revisión humana, una con la cédula rechazada y una con el canon sobre la mitad del ingreso) y seis expedientes con historial: `bemani-torre-a-101` (arriendo activo), `bemani-torre-b-204` (rol de pagos en revisión humana), `bemani-torre-c-305` (arriendo activo; en mora y con una multa solo con el módulo de pagos encendido, ADR 0030), `bemani-torre-a-402` (arriendo terminado), `bemani-torre-d-110` (aprobado, listo para generar el contrato) y `bemani-casa-12` (una cédula rechazada por la IA). La bitácora trae diez hitos con fechas pasadas |
| Archivos | Tres PDF cualesquiera, renombrados `rol-de-pagos.pdf`, `cedula-borrosa.pdf` y `cedula-alterada.pdf`. En modo simulado la IA decide por el nombre: `alterad`, `fraude` o `rechazo` → rechazo; `borroso`, `dudoso` o `revision` → revisión humana; el resto → aprobado |
| Pantalla | Navegador a 1440 px de ancho, con la barra lateral visible |

## Recorrido

| Min | Rol | Qué hacer | Qué decir |
| --- | --- | --- | --- |
| 0:00 | Administrador | Abrir **Ecosistema** | El problema: validar arriendos con documentos falsificables y sin trazabilidad. La solución tiene tres piezas: IA (OE2), contratos en Besu (OE3) y un oráculo con API y gateway (OE4). Datos personales fuera de la cadena (ADR 0005) |
| 0:30 | Arrendador | **Catálogo de arriendos → Publicar inmueble**, como encargado o inmobiliaria. Abrir «Departamento de dos habitaciones con balcón» | Dueños, inmobiliarias y encargados publican sus departamentos o casas. Cada inmueble lista a quienes quieren arrendarlo, ordenados por puntaje BEMANI |
| 1:00 | Arrendador | Abrir la postulación con el puntaje más alto y luego la de Jorge; **Ver documento** en su rol de pagos | El puntaje explica cada punto: documentos, capacidad de pago, historial en BEMANI, confianza de la IA y ajuste al inmueble. Con documentos sin verificar, «Aceptar» está bloqueado: la decisión es humana y el puntaje solo la apoya (LOPDP, art. 20) |
| 1:30 | Arrendatario | **Catálogo de arriendos**, elegir un inmueble y **Enviar postulación**; luego **Subir mis documentos** | La postulación abre el expediente: los documentos van al mismo flujo de IA. El ingreso se guarda cifrado y el arrendador solo ve la relación canon/ingreso |
| 2:00 | Administrador | **Verificación manual** → expediente de Jorge → **Resolver revisión** | La cola de lo que la IA no confirmó. El administrador ve el archivo original junto al resultado de la IA y aprueba o rechaza con su firma. Cada apertura del archivo queda en la bitácora (ADR 0029) |
| 2:15 | Arrendador | **Expedientes → Nuevo expediente** (`bemani-demo-1`), invitar al arrendatario y subir su cédula y el certificado de propiedad | La plataforma solo entrega ids; el módulo crea el expediente y cifra cada archivo. On-chain solo viaja una huella con sal |
| 1:45 | Arrendatario | Subir `rol-de-pagos.pdf` y luego `cedula-alterada.pdf`; abrir **Resultado IA** del rechazado | Caso de **fraude**: la IA lo rechaza y explica por qué. La parte puede subir otro documento; nada llega a la cadena |
| 2:45 | Arrendatario | Volver a subir la cédula con el nombre `cedula-borrosa.pdf` | Caso **dudoso**: la IA no decide sola y lo manda a revisión humana |
| 3:15 | Administrador | **Resolver revisión → Aprobar y atestar** con un motivo de al menos 10 caracteres, sin datos personales | La decisión humana se firma con EIP-712 y el oráculo la atesta en EAS. El motivo queda en la bitácora; on-chain solo su hash |
| 3:45 | Arrendador | Con el expediente aprobado, **Generar contrato**; firmar | El oráculo registra el contrato en el `LeaseManager` |
| 4:15 | Arrendatario, luego Administrador | **Firmar contrato**; el administrador **Confirmar y activar** | Ambas firmas con cuentas custodiadas; el arriendo queda ACTIVO on-chain. La cadena es el registro inmutable del contrato aprobado: no mueve dinero (ADR 0030) |
| 4:45 | Cualquiera | En un documento, **QR → Abrir la verificación** | Cualquier tercero (un guardia, un banco) verifica el documento por su huella sin ver datos personales |
| 5:15 | Auditor | **Evidencia de la tesis** | La bitácora se comprueba en vivo. Luego, las cifras medidas por objetivo, con su fuente, incluida la limitación reconocida: el 69,2 % de fraudes detectados de punta a punta |
| 6:00 | Administrador | **Así se monta en BEMANI → Arriendos con IA**; cambiar el usuario a «Guardia de seguridad» y a «Arrendatario» | Integrabilidad: la plataforma real no usa rutas con URL y el módulo entra como una pantalla más. Cada rol de BEMANI se traduce a un rol de gobernanza; el guardia no tiene acceso |
| 6:45 | | Cierre | Trabajo futuro: piloto con documentos reales, hosting del módulo, integración con el backend de BEMANI por API y webhooks, y encender el módulo de pagos con token de garantía (ya implementado y probado, apagado por la ADR 0030) |

## Si algo falla

- **Un paso asíncrono tarda** (IA u oráculo): la vista se actualiza sola cada 2 s. En modo simulado, `VITE_SIMULADOR_RETARDO_MS` acorta la espera.
- **El rol no cambia en la pila local**: entrar de nuevo con `<rol>@bemani.local`; la clave se guarda solo en la pestaña.
- **Sin red**: el modo simulado y la demo estática (`VITE_DEMO=1`) funcionan sin conexión una vez cargados. Si la consola en línea no abre, la misma demo corre en el equipo con `pnpm --filter @gobernanza/web dev`.
