# ADR 0002: Monorepo pnpm + Turborepo

- Estado: Aceptada
- Fecha: 2026-10-22

## Contexto

El módulo tiene cinco piezas que evolucionan juntas: API (TypeScript), oráculo (TypeScript), motor IA (Python), contratos (Solidity) y SDK (TypeScript generado).

## Decisión

Un único repositorio con workspaces pnpm y Turborepo para las piezas TypeScript. El motor IA (`services/idp`) se gestiona con `uv` y los contratos (`packages/contracts`) con Foundry, ambos orquestados desde el mismo CI.

## Consecuencias

- Un cambio de contrato de API, ABI y SDK se revisa en un solo pull request.
- El CI debe soportar tres toolchains (Node, Python, Foundry).
