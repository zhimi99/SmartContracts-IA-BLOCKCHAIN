# Clasificación de datos: off-chain y on-chain

Regla única: **nada que identifique a una persona entra a la cadena** (ver [ADR 0005](../adr/0005-datos-personales-off-chain.md)).

| Dato | Clase | Dónde vive | Protección |
| --- | --- | --- | --- |
| Archivo original del documento | Personal sensible | Supabase Storage, bucket privado | AES-256-GCM por archivo, clave por expediente en Vault, URL firmada de 5 min |
| Texto OCR y campos extraídos | Personal sensible | PostgreSQL, esquema `gobernanza` | Cifrado de columnas sensibles, Row Level Security |
| Resultado de validación y explicación por campo | Interno | PostgreSQL | Acceso por rol |
| Bitácora de auditoría | Interno | PostgreSQL, solo inserción | Encadenada por hash; raíz anclada on-chain a diario |
| Hash SHA-256 del documento + salt | Público, no personal | On-chain (atestación EAS) | El salt impide adivinar el documento por fuerza bruta |
| Resultado de la atestación | Público | On-chain | Firmado por el oráculo |
| Id del contrato, estado, fechas, canon, depósito | Público entre participantes | On-chain (`LeaseAgreement`) | Red permisionada; sin datos de las partes |
| Direcciones de las partes | Seudónimo | On-chain | Custodiadas, sin vínculo público a la cédula |
| Vínculo dirección ↔ usuario | Personal | PostgreSQL | Solo el módulo lo resuelve |
