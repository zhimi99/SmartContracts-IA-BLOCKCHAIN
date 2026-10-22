# ADR 0011: Un solo LeaseManager en lugar de fábrica, contratos por arriendo y escrow separado

- Estado: Aceptada
- Fecha: 2026-10-22

## Contexto

El diseño del OE1 nombraba `LeaseAgreement` + `LeaseFactory`, `Escrow` y `DocumentRegistry` como contratos separados. Al implementarlos sobre EAS y OpenZeppelin 5 aparecen alternativas más simples con las mismas garantías.

## Decisión

- Un único contrato `LeaseManager` (UUPS, almacenamiento ERC-7201) guarda todos los arriendos en un mapping, custodia los depósitos y emite cada arriendo como token ERC-721 intransferible (ERC-5192).
- La certificación documental usa directamente EAS con un resolver propio (`OracleAttesterResolver`); no hay `DocumentRegistry` aparte.
- La gobernanza on-chain la provee el `AccessManager` de OpenZeppelin; no hay `GovernanceRegistry` propio.

## Alternativas descartadas

- Un contrato por arriendo creado por fábrica (o clones EIP-1167): más despliegues y más superficie de actualización.
- Escrow separado: duplica la máquina de estados y abre una llamada entre contratos en cada liquidación.

## Consecuencias

- Un solo contrato que auditar, actualizar y monitorear; consultas de arriendos por id.
- Un error en `LeaseManager` afecta a todos los arriendos: se mitiga con pruebas de invariantes, actualización UUPS restringida al Administrador y análisis estático.
