# ADR 0019: Contratos y pagos en la API, con solicitudes que aprueba el administrador, vigilancia de mora y SDK generado del contrato

- Estado: Aceptada
- Fecha: 2026-10-23

## Contexto

Desde la versión 0.5.0 el oráculo ejecuta las siete operaciones del `LeaseManager` (ADR 0016). La API de la versión 0.6.0 (ADR 0017) ya cubría los expedientes y documentos, pero no los contratos. Hasta esta versión `openapi.yaml` describía los endpoints de contratos y pagos sin implementación.

La ADR 0016 dejó cuatro asuntos para la API:

- **Respaldo de cada operación.** Toda operación con efecto económico necesita la decisión firmada de un administrador, pero los pagos y las terminaciones también los inicia una parte.
- **Calendario.** El calendario se fija al crear el arriendo on-chain y no se corrige después, así que la regla que lo calcula debe quedar definida.
- **Duplicados.** La API debe evitarlos aunque la plataforma reintente o dos personas actúen a la vez. El oráculo solo ve un `operacionId` por operación.
- **Mora.** Alguien debe pedir `MARCAR_MORA` cuando vence el plazo de gracia.

Además, la plataforma existente (frontend React + Vite y backend Next.js) necesitaba un cliente tipado para consumir la API sin reescribir a mano los tipos de `openapi.yaml`.

## Decisión

1. **Una operación por acción de negocio.** Cada acción sobre el arriendo es una fila `operacion_contrato`, y su `id` es el `operacionId` que recibe el oráculo, repetido en cada reintento.
   - Estados:
     - `PENDIENTE_APROBACION`: la pidió una parte;
     - `ENVIADA`: va al oráculo;
     - `EJECUTADA` o `RECHAZADA`: el desenlace.
   - El índice único parcial `operacion_vigente` sobre `(contrato_id, tipo, clave)`, sin contar las rechazadas, impide duplicar una operación vigente. La `clave` depende del tipo:
     - vacía en `CREAR`, `ACTIVAR` y `TERMINAR`, porque hay una por contrato;
     - el rol en `FIRMAR`;
     - el período en `REGISTRAR_PAGO` y `MARCAR_MORA`;
     - ninguna en `LIQUIDAR_DEUDA`, que se protege por monto y deuda disponible.
   - Un pago es la operación `REGISTRAR_PAGO`, y el id del pago es el de la operación.
2. **Quién inicia cada operación:**

   | Operación | Endpoint | Quién la inicia | Respaldo on-chain |
   | --- | --- | --- | --- |
   | `CREAR` | `POST /v1/expedientes/{id}/contrato` | Arrendador del expediente o administrador | Atestaciones de ambas partes |
   | `FIRMAR` | `POST /v1/contratos/{id}/firmas` | Cada parte, con su cuenta custodiada (`LeaseSignature`) | Firma de la parte |
   | `ACTIVAR` | `POST /v1/contratos/{id}/activacion` | Administrador | `DecisionArriendo` |
   | `REGISTRAR_PAGO` | `POST /v1/contratos/{id}/pagos` | Arrendatario (solicitud) o administrador | `DecisionArriendo` |
   | `LIQUIDAR_DEUDA` | `POST /v1/contratos/{id}/pagos-multa` | Arrendatario (solicitud) o administrador | `DecisionArriendo` |
   | `TERMINAR` | `POST /v1/contratos/{id}/terminacion` | Arrendador o arrendatario (solicitud) o administrador | `DecisionArriendo` |
   | `MARCAR_MORA` | Ninguno | Vigilante de mora de la API | Calendario fijado al crear |

3. **Solicitudes de las partes.**
   - Lo que pide una parte queda en `PENDIENTE_APROBACION` y aparece en `solicitudesPendientes` del contrato.
   - El administrador lo decide con `POST /v1/solicitudes/{solicitudId}/decision`, con un motivo obligatorio que queda en la bitácora:
     - al aprobar, la API vuelve a validar la operación contra el estado actual, firma `DecisionArriendo` con la cuenta custodiada del administrador y la envía al oráculo;
     - un rechazo queda en la API, sin llegar a la cadena.
   - Lo que inicia un administrador se firma y se envía en la misma petición.
4. **Reglas antes de enviar.**
   - Los períodos se registran en orden. Se cuentan los ya pagados on-chain más los pagos `ENVIADA`.
   - El pago mensual es por el canon completo, y la fecha de pago no puede ser futura.
   - Un pago de multas no supera la deuda disponible, descontados los pagos de multas `ENVIADA`.
   - `FIN_DE_PLAZO` exige que haya llegado la fecha de fin.
   - La multa no se calcula en la API: llega del oráculo en el efecto del pago, leída del evento on-chain.
5. **Calendario mensual.**
   - Hay un período por cada mes que empieza antes de `fin`, contado desde `inicio`. El día se ajusta al último día del mes si no existe (inicio el 31 de enero → 28 de febrero).
   - Cada período vence el día `diaDePago`:
     - del mismo mes si el día de inicio no lo supera;
     - del mes siguiente si lo supera.
   - Todas las fechas son a las 00:00 UTC.
   - Si un vencimiento cae después de `fin`, el contrato se rechaza con 400, porque el oráculo exige vencimientos dentro del plazo.
   - El máximo es de 600 períodos.
6. **Política v1 del arriendo.** Se añaden `diasGracia: 5` y `multaBps: 500` (multa del 5 % del canon por cada pago registrado después del plazo de gracia). El contrato guarda la versión de la política con la que se generó, y esa versión viaja on-chain en los términos.
7. **El estado del contrato refleja la cadena.**
   - Después de `BORRADOR`, el contrato toma el estado, los períodos pagados y la deuda que informa cada `oraculo.resultado-operacion`.
   - Los resultados pueden repetirse o llegar en desorden:
     - un resultado `EJECUTADA` prevalece sobre un rechazo;
     - el estado del arriendo solo se toma de un bloque igual o posterior al último aplicado.
   - Si el oráculo rechaza `CREAR`, el contrato sigue `BORRADOR` con `motivoRechazo` y se puede generar otra vez con el mismo id.
   - El expediente pasa a `CONTRATADO` cuando el arriendo queda registrado on-chain y a `CERRADO` cuando termina.
   - Se notifican los webhooks `contrato.validado`, `contrato.firmado` (con las dos firmas), `contrato.activo`, `pago.registrado`, `contrato.en_mora` y `contrato.terminado`.
8. **Vigilancia de mora en la API.**
   - Una tarea periódica (`API_VIGILANCIA_MORA_S`, por defecto cada hora; `0` la desactiva) recorre los contratos `ACTIVO`.
   - Pide `MARCAR_MORA` cuando terminó el último día de gracia: `vence + (diasGracia + 1)` días. Así un pago con fecha del último día de gracia todavía llega a tiempo.
   - Omite el contrato en tres casos:
     - tiene una operación `ENVIADA`;
     - hay un pago de ese período esperando aprobación;
     - el oráculo rechazó la marca de ese período en las últimas 24 horas.
   - El `LeaseManager` vuelve a comprobar el plazo con la hora del bloque.
9. **Configuración nueva:**
   - `API_LEASE_MANAGER`, la dirección del `LeaseManager` y dominio de `LeaseSignature`. Sin ella, firmar responde 409 y la API lo advierte al arrancar;
   - `API_EXPLORADOR_URL`, opcional, para el enlace `explorerUrl` de cada transacción.
10. **SDK generado del contrato (`packages/sdk`).**
    - Los tipos se generan desde `openapi.yaml` con `openapi-typescript`, y el cliente es `openapi-fetch`. El archivo generado se versiona en git y CI comprueba que coincida con el contrato.
    - Incluye:
      - el verificador de webhooks con Web Crypto, que funciona en Node, Edge y navegador;
      - el token de cuentas de servicio, con caché y renovación;
      - los errores RFC 9457 como `ErrorApi`.
    - Compila con TypeScript 5.9, no con la 7 del resto del monorepo:
      - el generador necesita la API de compilador de TypeScript 5, que TypeScript 7 ya no expone en JavaScript;
      - los `.d.ts` publicados quedan comprobados con la versión que usa la plataforma.
    - Lleva la versión del módulo. `version:preparar` la actualiza y el workflow de publicación adjunta el paquete `.tgz` a cada GitHub Release.

## Alternativas descartadas

- **Registrar el pago sin aprobación cuando lo informa el arrendatario:** contradice la regla 2 de gobernanza. La parte que paga declararía su propio pago, y el oráculo lo rechazaría sin `DecisionArriendo`.
- **Una tabla por tipo de operación** (pagos, firmas, terminaciones): repite el ciclo de estados, la idempotencia y la aplicación de resultados en cada tabla, que el oráculo ya trata como un solo mensaje (ADR 0016).
- **Calcular la multa en la API:** duplicaría la regla del `LeaseManager` y podría diferir de la cifra on-chain por la hora del bloque.
- **Vigilante de mora en el oráculo,** como sugería la ADR 0016: el oráculo tendría que leer el estado de cada arriendo para no pedir dos veces la misma marca. La API ya conoce los pagos pendientes de aprobación y las operaciones en vuelo, que deben frenar la marca. Queda como mejora si el oráculo pasa a leer eventos on-chain.
- **Cliente escrito a mano o generado en tiempo de ejecución:** se desalinea del contrato sin aviso y obliga a mantener los tipos dos veces.
- **Publicar el SDK en npm o en GitHub Packages:** el repositorio y la API son privados. El paquete adjunto al Release basta para la plataforma y queda ligado a la versión del módulo.

## Consecuencias

- **El flujo de contratación está completo de punta a punta.** Sobre la API se puede recorrer generar, firmar, activar, pagar, cobrar multas, marcar la mora y terminar, con cada escritura económica respaldada por una firma verificable.
- **Las partes no esperan a la cadena para equivocarse.** Los errores de orden, monto o estado se responden en la petición (400 o 409), y la API los vuelve a comprobar al aprobar.
- **Se suma una tarea periódica en la API.** Con varias réplicas, el índice `operacion_vigente` y el bloqueo de la fila del contrato evitan marcas duplicadas. Cada réplica revisa la lista completa, así que conviene activarla en una sola.
- **La plataforma consume la API con tipos, sin copiarlos.** Un cambio de endpoint empieza en `openapi.yaml`, se regenera el SDK y se publica con la versión del módulo.
- **El SDK depende de TypeScript 5.9 para generar y compilar.** Cuando `openapi-typescript` admita TypeScript 7 se puede unificar la versión.
