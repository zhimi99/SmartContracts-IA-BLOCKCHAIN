# packages/contracts: Contratos inteligentes (Solidity + Foundry)

Se implementa en OE3 sobre Hyperledger Besu con QBFT ([ADR 0006](../../docs/adr/0006-besu-qbft.md)).

| Contrato | Responsabilidad |
| --- | --- |
| `GovernanceRegistry` | Roles y permisos on-chain (OpenZeppelin 5 `AccessManager`) |
| `DocumentRegistry` / EAS | Esquema `DocumentoValidado` y atestaciones por hash ([ADR 0007](../../docs/adr/0007-atestaciones-eas-eip712.md)) |
| `LeaseAgreement` + `LeaseFactory` | Máquina de estados del arriendo (UUPS actualizable), contrato como token ERC-721 intransferible (ERC-5192) |
| `Escrow` | Depósito, pagos, multa por mora y liquidación con token ERC-20 de garantía simulado |

Calidad: pruebas unitarias, fuzzing e invariantes con Foundry; análisis estático con Slither y Aderyn; cobertura mayor al 90%.
