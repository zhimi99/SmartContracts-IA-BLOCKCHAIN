# Registro de decisiones de arquitectura (ADR)

Cada decisión relevante se documenta con el formato: contexto, decisión, alternativas y consecuencias. Una ADR aceptada no se edita; si cambia, se crea una nueva que la reemplaza.

| # | Decisión | Estado |
| --- | --- | --- |
| [0001](0001-modulo-api-first.md) | Módulo API-first independiente de la plataforma existente | Aceptada |
| [0002](0002-monorepo.md) | Monorepo pnpm + Turborepo con servicios TypeScript y Python | Aceptada |
| [0003](0003-arquitectura-hexagonal.md) | Arquitectura hexagonal en la API | Aceptada |
| [0004](0004-autenticacion-supabase.md) | Autenticación con JWT de Supabase Auth | Aceptada |
| [0005](0005-datos-personales-off-chain.md) | Datos personales solo off-chain | Aceptada |
| [0006](0006-besu-qbft.md) | Hyperledger Besu con consenso QBFT | Aceptada |
| [0007](0007-atestaciones-eas-eip712.md) | Atestaciones con EAS y firmas EIP-712 | Aceptada |
| [0008](0008-oraculo-unico-escritor.md) | Oráculo como único escritor on-chain con billeteras custodiadas | Aceptada; la clave en Vault se concreta en [0021](0021-cuenta-del-oraculo-en-vault.md) |
| [0009](0009-mensajeria-outbox.md) | Comunicación asíncrona con outbox + Redis/BullMQ | Aceptada |
| [0010](0010-stack-ia.md) | IA con PyTorch, PaddleOCR y VLM detrás de `ExtractorPort` | Aceptada |
| [0011](0011-lease-manager-unico.md) | Un solo LeaseManager (UUPS, ERC-5192) sobre EAS y AccessManager | Aceptada |
| [0012](0012-extractor-dual.md) | Extractor dual: API de LLM y modelo local, con estrategias de respaldo y consenso | Aceptada |
| [0013](0013-versionado-y-publicacion.md) | Versionado semántico único y publicación con tags y GitHub Releases | Aceptada |
| [0014](0014-oraculo-idempotente.md) | Oráculo idempotente: transacción prefirmada, estado en PostgreSQL y mensajes internos versionados | Aceptada; punto 1 modificado por [0015](0015-revision-humana-y-revocacion.md) |
| [0015](0015-revision-humana-y-revocacion.md) | Decisiones firmadas del administrador para la revisión humana y la revocación de atestaciones | Aceptada |
| [0016](0016-operaciones-del-arriendo.md) | Operaciones del arriendo en el oráculo, con decisiones firmadas y calendario fijado al crear | Aceptada; el vigilante de mora queda en la API por [0019](0019-contratos-y-pagos-en-la-api.md); el calendario se guarda on-chain por [0026](0026-calendario-on-chain-y-canon-impago.md) |
| [0017](0017-api-de-integracion.md) | API de integración con NestJS y Prisma, outbox transaccional y validación desde el contrato | Aceptada |
| [0018](0018-custodia-cifrado-y-huella.md) | Cuentas custodiadas, cifrado de documentos y huella con sal | Aceptada |
| [0019](0019-contratos-y-pagos-en-la-api.md) | Contratos y pagos en la API, con solicitudes que aprueba el administrador, vigilancia de mora y SDK generado del contrato | Aceptada; pagos y mora apagados por defecto por [0030](0030-cadena-como-registro-y-pagos-como-trabajo-futuro.md) |
| [0020](0020-api-gateway-y-pruebas.md) | API Gateway con Traefik y pruebas de carga, estrés y seguridad | Aceptada |
| [0021](0021-cuenta-del-oraculo-en-vault.md) | Cuenta del oráculo en HashiCorp Vault con un plugin de firma secp256k1 | Aceptada |
| [0022](0022-corpus-sintetico-forense-y-mlflow.md) | Corpus sintético, análisis forense calibrado y evaluación en MLflow | Aceptada |
| [0023](0023-clasificador-y-ner-verificador.md) | Clasificador de tipo y NER verificador en ONNX (política v3) | Aceptada; modelo base reemplazado por la 0024 |
| [0024](0024-beto-como-modelo-base.md) | BETO como modelo base de los modelos de texto afinados | Aceptada |
| [0025](0025-modulo-react-montable-y-consola.md) | Módulo React montable en la plataforma (`@gobernanza/ui`), consola de demostración con modo simulado y bandeja de expedientes en la API | Aceptada |
| [0026](0026-calendario-on-chain-y-canon-impago.md) | Calendario on-chain firmado por las partes y cobro del canon impago contra el depósito | Aceptada; aplica solo con el módulo de pagos encendido por [0030](0030-cadena-como-registro-y-pagos-como-trabajo-futuro.md) |
| [0027](0027-consola-en-linea.md) | Consola de demostración publicada en línea (Vercel) en modo simulado, con despliegue continuo desde `main` | Aceptada |
| [0028](0028-catalogo-postulaciones-y-puntaje-bemani.md) | Catálogo de arriendos, postulaciones que abren el expediente y puntaje BEMANI explicable como apoyo a la decisión | Aceptada |
| [0029](0029-visor-de-documentos.md) | Ver el archivo original de un documento para verificarlo: acceso por rol y por postulación, bitácora de cada consulta y visor con pdf.js | Aceptada |
| [0030](0030-cadena-como-registro-y-pagos-como-trabajo-futuro.md) | La cadena como registro de contratos aprobados; el módulo de pagos (depósito, pagos, mora y multas) queda apagado como trabajo futuro | Aceptada |
