# Arquitectura del módulo

El módulo es un servicio API-first que la plataforma existente consume por REST y webhooks. Se divide en dos zonas: **off-chain** (datos personales cifrados, IA, expedientes) y **on-chain** (hashes, estados, atestaciones y lógica del arriendo). El oráculo es el único puente entre ambas.

## Componentes

```mermaid
flowchart TB
  app["App existente<br/>React + Vite / Next.js API<br/>módulo @gobernanza/ui y cliente @gobernanza/sdk"] --> gw["API Gateway (Traefik)<br/>TLS, límite de peticiones,<br/>cabeceras de seguridad, CORS"]
  gw --> api["API del módulo (NestJS)<br/>REST /v1 + webhooks, Prisma<br/>verifica el JWT de Supabase"]
  api -- "red privada, token de servicio" --> idp["Motor IDP (FastAPI)<br/>OpenCV, PaddleOCR,<br/>Claude + VLM local, reglas"]
  api <--> data[("PostgreSQL, Supabase Storage,<br/>Redis + BullMQ, Vault")]
  data -- "cola: atestar, revocar u operar el arriendo" --> oracle["Microservicio Oráculo<br/>verifica firmas de la IA y del Admin (EIP-712),<br/>viem, transacción prefirmada idempotente"]
  oracle -- "sincroniza estado" --> api
  oracle -- "pide firmas (AppRole)" --> vault["Vault + plugin firmante-eth<br/>clave secp256k1 del oráculo,<br/>destinos permitidos, auditoría"]
  oracle <-- "tx firmadas / eventos" --> besu
  subgraph besu ["Hyperledger Besu (QBFT, 4 nodos)"]
    gov["AccessManager<br/>roles de gobernanza"]
    eas["EAS + OracleAttesterResolver<br/>atestaciones DocumentoValidado"]
    lease["LeaseManager (UUPS, ERC-5192)<br/>registro de contratos: estados y firmas"]
    token["GuaranteeToken<br/>ERC-20 de garantía<br/>(solo con el módulo de pagos)"]
  end
  api -- "webhooks HMAC" --> app
```

## Flujo TO-BE de validación y contratación

El flujo empieza en el catálogo ([ADR 0028](../adr/0028-catalogo-postulaciones-y-puntaje-bemani.md)): un dueño, una inmobiliaria o un encargado publica el inmueble y el arrendatario postula. La postulación abre el expediente; el expediente también se puede crear directamente, como antes.

```mermaid
flowchart TD
  p0[Arrendador publica el inmueble en el catálogo] --> p1[Arrendatario postula con sus datos]
  p1 --> a
  p1 -. puntaje BEMANI y sugerencias .-> p2{Arrendador decide}
  p2 -- "acepta (solo con verificación completa)" --> p3[Entra al expediente; el inmueble queda reservado]
  p2 -- rechaza --> p4[Postulación y expediente rechazados]
  a[Se abre el expediente] --> b[Las partes suben sus documentos]
  b --> c["Motor IA valida<br/>OpenCV, PaddleOCR, VLM, reglas + NER<br/>score firmado EIP-712"]
  c --> d{Score}
  d -- bajo --> r[Rechazado: nuevo documento]
  r -- vuelve a subir --> b
  d -- medio --> h[Revisión humana: Admin aprueba o rechaza]
  h -- rechaza --> r
  h -- "aprueba (firma EIP-712)" --> e[Oráculo emite atestación EAS]
  d -- alto --> e
  e -- fraude detectado después --> v["Admin revoca (firma EIP-712)<br/>Oráculo revoca en EAS"]
  e -- todos los documentos aprobados --> f["Oráculo registra el contrato on-chain<br/>con su calendario; las partes lo firman (EIP-712)"]
  f -- "Admin confirma la entrada en vigencia (firma EIP-712)" --> g["Contrato activo on-chain<br/>registro inmutable en el LeaseManager"]
```

Desde la v0.19.0 la cadena es el registro inmutable de los documentos validados y de cada contrato aprobado. El módulo de pagos (depósito en custodia, pagos, mora, multas y liquidación) está implementado pero apagado por defecto, como trabajo futuro ([ADR 0030](../adr/0030-cadena-como-registro-y-pagos-como-trabajo-futuro.md)). En los diagramas siguientes, los estados y transiciones de dinero aplican solo con el módulo encendido.

## Máquina de estados del contrato

```mermaid
stateDiagram-v2
  [*] --> Borrador
  Borrador --> Validado: el oráculo registra el arriendo con las atestaciones de ambas partes
  Validado --> Firmado: ambas partes firman
  Firmado --> Activo: Admin confirma la entrada en vigencia (con pagos, el depósito en custodia)
  Activo --> EnMora: solo con pagos, vence el plazo de gracia (vigilante de mora)
  EnMora --> Activo: paga + multa
  Activo --> Terminado: fin de plazo o terminación (sin pagos, solo se registra el motivo)
  EnMora --> Terminado: liquida con depósito
  Terminado --> [*]
```

Esta máquina vive en `LeaseManager` (ver [ADR 0011](../adr/0011-lease-manager-unico.md)); Borrador existe solo off-chain.

- **Quién mueve los estados.** Solo el oráculo los mueve on-chain. Cada transición con efecto económico (activar, pagos, pagos de multas y terminación) exige la decisión firmada de un administrador ([ADR 0016](../adr/0016-operaciones-del-arriendo.md)).
- **Solicitudes de las partes.** Cuando una parte pide un pago o la terminación, la solicitud espera la aprobación del administrador en la API ([ADR 0019](../adr/0019-contratos-y-pagos-en-la-api.md)).
- **Mora.** Solo con el módulo de pagos: el vigilante de mora de la API pide marcarla cuando termina el plazo de gracia ([ADR 0030](../adr/0030-cadena-como-registro-y-pagos-como-trabajo-futuro.md)).
- **Política y vencimientos.** La mora y la multa usan la versión de política vigente al generar el contrato, y los vencimientos salen del calendario fijado al registrarlo on-chain.
- **Estado en la API.** La API refleja el estado que informa el oráculo después de cada transacción.

## Modelo de dominio (esquema `gobernanza`)

| Entidad | Campos principales | Relación |
| --- | --- | --- |
| `Inmueble` | id, arrendadorId, calidad (propietario, inmobiliaria o encargado), tipo, sector, canon, depósito, características, disponibleDesde, estado | Catálogo; tiene Postulaciones ([ADR 0028](../adr/0028-catalogo-postulaciones-y-puntaje-bemani.md)) |
| `Postulacion` | id, inmuebleId, postulanteId, estado, ocupantes, mascotas, fechaIngreso, nombre, ingreso y mensaje (cifrados) | Pertenece a un Inmueble; abre un Expediente (1 a 1). El puntaje BEMANI se calcula al leerla |
| `Expediente` | id, externalPropertyId, estado, policyVersion, createdBy | Raíz; tiene Partes, Documentos y un Contrato |
| `Parte` | id, externalUserId, rol, direccion (cuenta custodiada, ADR 0018), datos declarados (cifrados) | Pertenece a un Expediente |
| `Documento` | id, tipo, storageKey, sha256, salt, huella = SHA-256(salt ‖ sha256), mime, estado | Pertenece a una Parte; on-chain solo llega la huella (ADR 0018) |
| `Extraccion` | documentoId, ocrText (cifrado), campos (cifrado), motor, modelVersion | 1 a 1 con Documento |
| `Validacion` | documentoId, decision, score, hallazgos, firmaEip712 | 1 a N con Documento |
| `RevisionHumana` | validacionId, adminId, decision, motivo, firmaEip712 | Opcional por Validación |
| `Atestacion` | documentoId, easUid, txHash, bloque, revisor, revocada, revocador | 1 a 1 con Documento aprobado |
| `Contrato` | id, leaseId, canon, deposito, inicio, fin, diaDePago, calendario, politicaVersion, estado, firmas, periodosPagados, deuda | 1 a 1 con Expediente |
| `OperacionContrato` | contratoId, tipo, parámetros, estado, decisión firmada del administrador, txHash, efecto (multa o reparto del depósito) | N por Contrato; un pago es una operación `REGISTRAR_PAGO` |
| `EventoAuditoria` | actor, accion, entidad, payloadHash, prevHash | Bitácora encadenada |

Soporte: `Politica` (versionada), `WebhookSubscription`, `OutboxEvent`, `Idempotencia` y `Revocacion`. En la versión 0.6.0, los campos extraídos viven cifrados en `Validacion` y `Extraccion` queda para cuando se guarde el texto OCR ([ADR 0017](../adr/0017-api-de-integracion.md)). Desde la versión 0.7.0, los pagos, las firmas, las solicitudes de las partes y la terminación son filas de `OperacionContrato` ([ADR 0019](../adr/0019-contratos-y-pagos-en-la-api.md)).
