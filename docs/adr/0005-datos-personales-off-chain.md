# ADR 0005: Datos personales solo off-chain

- Estado: Aceptada
- Fecha: 2026-10-22

## Contexto

La Ley Orgánica de Protección de Datos Personales (LOPDP) de Ecuador exige poder suprimir datos personales, y una blockchain es inmutable.

## Decisión

On-chain solo se registran hashes SHA-256 con salt aleatorio, estados, fechas, montos del token de garantía y direcciones seudónimas. Documentos y datos extraídos se guardan off-chain cifrados (AES-256-GCM, claves por expediente en Vault).

## Consecuencias

- El derecho de supresión se cumple borrando el dato off-chain; la huella on-chain no permite reconstruir a la persona.
- La verificación pública requiere presentar el documento original para recalcular el hash.
