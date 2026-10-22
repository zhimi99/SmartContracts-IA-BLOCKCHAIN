# ADR 0007: Atestaciones con EAS y firmas EIP-712

- Estado: Aceptada
- Fecha: 2026-10-22

## Contexto

La certificación de documentos validados debe ser verificable, revocable y basada en un estándar.

## Decisión

Se despliega Ethereum Attestation Service (EAS) en la red Besu con un esquema `DocumentoValidado(bytes32 docHash, uint8 tipo, uint16 score, bytes32 modelVersion)`. El motor IA firma cada resultado con EIP-712 y el oráculo verifica esa firma antes de emitir la atestación.

## Consecuencias

- Verificación pública por hash con un estándar abierto.
- Trazabilidad de qué versión de modelo validó cada documento.
