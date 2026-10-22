# ADR 0006: Hyperledger Besu con consenso QBFT

- Estado: Aceptada
- Fecha: 2026-10-22

## Contexto

El anteproyecto propone una red empresarial permisionada. Se necesita compatibilidad con Solidity y finalidad inmediata.

## Decisión

Red Hyperledger Besu con consenso QBFT y 4 nodos validadores, permisionamiento de nodos y cuentas, desplegada con Docker Compose. Blockscout como explorador.

## Alternativas descartadas

- Hyperledger Fabric: no usa EVM ni Solidity.
- Red pública: expone metadatos de gobernanza y tiene costos variables de gas.

## Consecuencias

- Tolera la caída de 1 de 4 validadores.
- Opción futura: anclar una raíz Merkle diaria en una testnet pública para verificabilidad externa.
