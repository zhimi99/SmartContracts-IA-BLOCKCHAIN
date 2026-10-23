# Registro de cambios

Todos los cambios relevantes del módulo de gobernanza se documentan en este archivo.

El formato sigue [Keep a Changelog 1.1.0](https://keepachangelog.com/es-ES/1.1.0/) y el proyecto usa [Versionado Semántico 2.0.0](https://semver.org/lang/es/). El proceso de publicación está en la [ADR 0013](docs/adr/0013-versionado-y-publicacion.md).

## [Sin publicar]

## [0.5.0] - 2026-10-23

Tercer incremento del OE4: el oráculo opera los arriendos en el `LeaseManager`.

### Añadido

- **Operaciones del arriendo en el oráculo (OE4)**: el trabajo `operar-arriendo` ejecuta las siete funciones del `LeaseManager`:
  - crear el arriendo, con un calendario de vencimientos que el oráculo fija y del que toma el `dueAt` de pagos y mora;
  - registrar la firma EIP-712 `LeaseSignature` de cada parte;
  - activar, registrar pagos, registrar pagos de multas y terminar, solo con la decisión EIP-712 `DecisionArriendo` de un administrador de `ORACULO_ADMINISTRADORES`, atada a la operación, al arriendo y a sus parámetros;
  - marcar la mora del período pendiente.
- **Idempotencia por operación**:
  - cada `operacionId` se ejecuta una sola vez, con la transacción prefirmada y persistida antes de difundirse;
  - cada contrato tiene a lo sumo una transacción en vuelo, y la siguiente operación espera con un error transitorio (`OperacionEnCurso`);
  - un contrato tiene un solo arriendo, y un pago o una mora solo se registran para el período pendiente on-chain.
- El resultado `oraculo.resultado-operacion` informa el efecto de los eventos (firmante, período, multa, reparto del depósito) y el estado del arriendo en el bloque de la transacción.
- El mensaje de rechazo nombra el error del contrato cuando la simulación revierte, por ejemplo `InvalidStatus(7, 1)`.
- Contrato público:
  - `POST /v1/contratos/{contratoId}/activacion` y `POST /v1/contratos/{contratoId}/pagos-multa`;
  - el estado on-chain del contrato (períodos pagados y deuda);
  - los estados de pago `PENDIENTE_APROBACION` y `RECHAZADO`;
  - el webhook `contrato.validado`.
- Mensajes internos `oraculo.operar-arriendo` y `oraculo.resultado-operacion`, con ejemplos firmados por un administrador y por una parte.
- Migración `003_operaciones_arriendo.sql` del esquema `oraculo` y variable `ORACULO_LEASE_MANAGER`.
- ADR 0016 (operaciones del arriendo, decisiones firmadas y calendario fijado al crear).
- Pruebas: 134 unitarias y 27 de integración, con cobertura del 97 % de líneas. Las de integración recorren el ciclo de vida completo de un arriendo contra anvil: crear, dos firmas, activar, pago al día, mora, pago con multa, pago de la multa y terminar.

### Cambiado

- La regla 2 de gobernanza reconoce dos escrituras sin decisión de un administrador, ambas verificadas on-chain: la firma del contrato por las partes y la mora del calendario. La matriz de permisos incluye la activación y el pago de multas.
- El `dueAt` de pagos y mora ya no lo envía la API en cada operación: sale del calendario fijado al crear el arriendo.
- Las cuentas del oráculo para EAS y para el `LeaseManager` comparten un solo adaptador (`CuentaOraculo`), que simula, firma y difunde con el mismo nonce.

## [0.4.0] - 2026-10-23

Segundo incremento del OE4: revisión humana con firma del administrador y revocación de atestaciones.

### Añadido

- **Revisión humana en el oráculo (OE4)**:
  - un resultado en `REVISION_HUMANA` se atesta si trae la decisión `APROBADO` firmada con EIP-712 (`DecisionRevision`) por un administrador de `ORACULO_ADMINISTRADORES`;
  - la decisión queda atada al resultado exacto que firmó el IDP, por su digest EIP-712;
  - `ATESTADO` informa el `revisor`, y la bitácora del oráculo registra quién decidió.
- **Revocación de atestaciones (OE4)**:
  - el trabajo `revocar-atestacion` revoca en EAS por decisión firmada de un administrador (`RevocacionAtestacion`);
  - usa la misma transacción prefirmada e idempotente que la atestación;
  - los estados nuevos son REVOCANDO y REVOCADA, y la API recibe `REVOCADO` o `REVOCACION_RECHAZADA`.
- Contrato público: `POST /v1/documentos/{documentoId}/revocacion`, el estado de documento `REVOCADO` y el webhook `documento.revocado`.
- Mensaje interno `oraculo.revocar-atestacion` y ejemplos con firmas reales del administrador.
- Migración `002_revision_y_revocacion.sql` del esquema `oraculo`.
- ADR 0015 (decisiones firmadas del administrador y revocación).
- Pruebas: 75 unitarias y 19 de integración contra anvil, PostgreSQL y Redis, con cobertura del 96 % de líneas.

### Cambiado

- Un rechazo del oráculo que no dejó nada en la cadena ya no es definitivo: la siguiente solicitud del mismo documento se evalúa otra vez (modifica la ADR 0014).
- Un resultado en revisión humana sin decisión se rechaza con `REVISION_SIN_DECISION`, en lugar de `DECISION_NO_APROBADA`.
- El identificador de los trabajos de rechazo en `api.resultados-oraculo` incluye el motivo, para que un rechazo posterior por otra causa también llegue a la API.
- La matriz de permisos incluye la revocación de atestaciones.

## [0.3.0] - 2026-10-23

Primer incremento del OE4: oráculo que certifica en EAS los documentos aprobados por el motor IDP.

### Añadido

- **Oráculo de atestaciones (OE4)** en `apps/oracle`, con TypeScript 7, viem, BullMQ y PostgreSQL, en arquitectura hexagonal:
  - consume `oraculo.atestaciones`, verifica la firma EIP-712 del motor IDP y aplica la política (solo `APROBADO`, firmantes autorizados, antigüedad máxima y receptor válido);
  - atesta en EAS con vigencia por tipo de documento (365 días para la cédula y el contrato, 90 para el resto);
  - una sola atestación por documento ante reintentos, caídas o mensajes repetidos: estado en el esquema `oraculo` de PostgreSQL y transacción prefirmada que se difunde de nuevo en lugar de firmarse otra vez;
  - bitácora de auditoría de solo inserción y resultado publicado en `api.resultados-oraculo`;
  - endpoint `GET /salud`, cierre ordenado e imagen Docker;
  - 34 pruebas unitarias y 12 de integración de punta a punta contra anvil, PostgreSQL y Redis, con cobertura del 94 % de líneas.
- Mensajes internos versionados con JSON Schema en `packages/api-contract/events/internos`: `oraculo.atestar-documento` y `oraculo.resultado-atestacion`.
- Vector de prueba EIP-712 compartido entre el motor IDP (Python) y el oráculo (TypeScript).
- ADR 0014 (oráculo idempotente con transacción prefirmada).
- Job de CI "Oráculo (TypeScript)" con PostgreSQL, Redis y anvil.

### Cambiado

- El motor IDP devuelve `mensajeFirmado`, el mensaje EIP-712 exacto que firmó, para que el oráculo lo verifique sin recalcularlo.

## [0.2.0] - 2026-10-23

Motor de IA base (OE2) y capa blockchain completa (OE3).

### Añadido

- **Smart contracts (OE3)** en `packages/contracts`, con Solidity 0.8.29, OpenZeppelin 5 y Foundry:
  - `OracleAttesterResolver`: resolver de EAS para el esquema `DocumentoValidado`, que solo acepta atestaciones del rol `ORACLE`;
  - `GuaranteeToken`: token ERC-20 de garantía simulado;
  - `LeaseManager` (UUPS, ERC-7201, ERC-5192): ciclo de vida del arriendo, firmas EIP-712 de las partes, depósito en garantía, pagos, mora con tope y liquidación;
  - script de despliegue con matriz de roles en `AccessManager` y renuncia del desplegador;
  - 34 pruebas unitarias, de fuzz e invariantes, con cobertura del 99 % de líneas.
- **Red Hyperledger Besu (OE3)** en `infra/besu`: 4 validadores QBFT (Besu 26.9.0), permisionamiento de nodos y cuentas, Blockscout opcional y `red.sh` para generar, iniciar, desplegar y verificar la red.
- **Motor IDP (OE2)** en `services/idp`, con Python 3.12 y FastAPI:
  - preprocesamiento con OpenCV (perspectiva, inclinación, ruido y contraste);
  - OCR con PaddleOCR PP-OCRv5 y Tesseract como línea base;
  - extractor dual: Claude por API y un VLM local con Ollama, con estrategias de respaldo y de consenso;
  - reglas deterministas (dígito verificador de cédula y RUC, vigencias, coherencia de nombre e identificación, anclaje al texto del OCR);
  - política de decisión versionada (aprobado, revisión humana o rechazado);
  - resultado firmado con EIP-712 para el oráculo;
  - 118 pruebas con cobertura mínima del 90 % e imagen Docker.
- ADR 0011 (un solo `LeaseManager`) y ADR 0012 (extractor dual).
- Jobs de CI: "Smart contracts", "Motor IDP (Python)" y "Red Besu (QBFT)", que levanta la red real, despliega y verifica roles y permisos.
- Proceso de versionado: este registro de cambios, `scripts/version.mjs` y el workflow «Publicación», que crea el tag y el GitHub Release de cada versión nueva que llega a `main` (ADR 0013).

### Cambiado

- La ADR 0004 (Supabase Auth) pasa a confirmada.
- El motor IDP queda en la red interna: solo lo invoca la API del módulo, con token de servicio.

## [0.1.0] - 2026-10-22

Arquitectura y gobernanza (OE1).

### Añadido

- Monorepo pnpm + Turborepo con la estructura de `apps/api`, `apps/oracle`, `services/idp`, `packages/contracts` y `packages/sdk`.
- Arquitectura: componentes, flujo TO-BE, máquina de estados del arriendo y modelo de dominio.
- Gobernanza: roles, matriz de permisos y clasificación de datos off-chain y on-chain.
- ADR 0001 a 0010.
- Contrato de API v1: OpenAPI 3.1 validado con Redocly y JSON Schema de los eventos de webhook, con pruebas.
- Docker Compose local (PostgreSQL y Redis) y CI en GitHub Actions.

[Sin publicar]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.5.0...HEAD
[0.5.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/releases/tag/v0.1.0
