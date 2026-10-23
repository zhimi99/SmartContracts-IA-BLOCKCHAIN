# Arquitectura del módulo

El módulo es un servicio API-first que la plataforma existente consume por REST y webhooks. Se divide en dos zonas: **off-chain** (datos personales cifrados, IA, expedientes) y **on-chain** (hashes, estados, atestaciones y lógica del arriendo). El oráculo es el único puente entre ambas.

## Componentes

```mermaid
flowchart TB
  app["App existente<br/>React + Vite / Next.js API"] --> gw["API Gateway (Traefik)<br/>JWT Supabase, rate limiting"]
  gw --> api["API del módulo (NestJS)<br/>REST /v1 + webhooks, Prisma"]
  api -- "red privada, token de servicio" --> idp["Motor IDP (FastAPI)<br/>OpenCV, PaddleOCR,<br/>Claude + VLM local, reglas"]
  api <--> data[("PostgreSQL, Supabase Storage,<br/>Redis + BullMQ, Vault")]
  data -- "cola: atestar o revocar" --> oracle["Microservicio Oráculo<br/>verifica firmas de la IA y del Admin (EIP-712),<br/>viem, transacción prefirmada idempotente"]
  oracle -- "sincroniza estado" --> api
  oracle <-- "tx firmadas / eventos" --> besu
  subgraph besu ["Hyperledger Besu (QBFT, 4 nodos)"]
    gov["AccessManager<br/>roles de gobernanza"]
    eas["EAS + OracleAttesterResolver<br/>atestaciones DocumentoValidado"]
    lease["LeaseManager (UUPS, ERC-5192)<br/>estados, firmas, depósito, mora"]
    token["GuaranteeToken<br/>ERC-20 de garantía"]
  end
  api -- "webhooks HMAC" --> app
```

## Flujo TO-BE de validación y contratación

```mermaid
flowchart TD
  a[Arrendador crea el expediente] --> b[Las partes suben sus documentos]
  b --> c["Motor IA valida<br/>OpenCV, PaddleOCR, VLM, reglas + NER<br/>score firmado EIP-712"]
  c --> d{Score}
  d -- bajo --> r[Rechazado: nuevo documento]
  r -- vuelve a subir --> b
  d -- medio --> h[Revisión humana: Admin aprueba o rechaza]
  h -- rechaza --> r
  h -- "aprueba (firma EIP-712)" --> e[Oráculo emite atestación EAS]
  d -- alto --> e
  e -- fraude detectado después --> v["Admin revoca (firma EIP-712)<br/>Oráculo revoca en EAS"]
  e -- todos los documentos aprobados --> f[Contrato generado y firmado]
  f --> g["Contrato activo on-chain<br/>LeaseManager + depósito en custodia"]
```

## Máquina de estados del contrato

```mermaid
stateDiagram-v2
  [*] --> Borrador
  Borrador --> Validado: IA aprueba todos los documentos
  Validado --> Firmado: ambas partes firman
  Firmado --> Activo: depósito en custodia del LeaseManager
  Activo --> EnMora: vence el plazo de gracia
  EnMora --> Activo: paga + multa
  Activo --> Terminado: fin de plazo o terminación
  EnMora --> Terminado: liquida con depósito
  Terminado --> [*]
```

Esta máquina vive en `LeaseManager` (ver [ADR 0011](../adr/0011-lease-manager-unico.md)); Borrador existe solo off-chain. Solo el oráculo puede mover estados on-chain. La mora y la multa usan la versión de política vigente al firmar.

## Modelo de dominio (esquema `gobernanza`)

| Entidad | Campos principales | Relación |
| --- | --- | --- |
| `Expediente` | id, externalPropertyId, estado, policyVersion, createdBy | Raíz; tiene Partes, Documentos y un Contrato |
| `Parte` | id, externalUserId, rol, walletAddress | Pertenece a un Expediente |
| `Documento` | id, tipo, storageKey, sha256, salt, mime, estado | Pertenece a una Parte |
| `Extraccion` | documentoId, ocrText (cifrado), campos (cifrado), motor, modelVersion | 1 a 1 con Documento |
| `Validacion` | documentoId, decision, score, hallazgos, firmaEip712 | 1 a N con Documento |
| `RevisionHumana` | validacionId, adminId, decision, motivo, firmaEip712 | Opcional por Validación |
| `Atestacion` | documentoId, easUid, txHash, bloque, revisor, revocada, revocador | 1 a 1 con Documento aprobado |
| `Contrato` | id, leaseAddress, tokenId, canon, deposito, inicio, fin, estado | 1 a 1 con Expediente |
| `Pago` | contratoId, periodo, monto, fecha, txHash, mora | N por Contrato |
| `EventoAuditoria` | actor, accion, entidad, payloadHash, prevHash | Bitácora encadenada |

Soporte: `Politica` (versionada), `WebhookSubscription`, `OutboxEvent`.
