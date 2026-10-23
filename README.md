# SmartContracts IA + Blockchain

**Módulo de Gobernanza Digital para la Validación y Contratación Inteligente de Arrendamientos** mediante Inteligencia Artificial y Blockchain, con el grupo de investigación GIHP4C, para la ciudad satélite BEMANI.

Trabajo de titulación de la Maestría en Transformación Digital e Innovación. Autor: Ing. Christian Zhiminaicela Segarra (Smartuz). Tutor: Ing. Gustavo Bravo Quezada.

## Qué hace

1. Las partes de un arriendo suben sus documentos (cédula, contrato, rol de pagos, certificado de propiedad, planilla de servicios).
2. Un motor de IA (OpenCV, PaddleOCR, VLM, PyTorch) los clasifica, extrae sus datos y los valida.
3. Un oráculo certifica los documentos aprobados en una red Hyperledger Besu mediante atestaciones EAS.
4. Un contrato inteligente en Solidity ejecuta el arriendo: firmas, depósito en garantía, pagos, mora y liquidación.

Ningún dato personal se guarda on-chain (LOPDP). El módulo se integra a la plataforma existente (React + Vite, Next.js, Supabase) por API REST y webhooks.

## Estructura

| Ruta | Contenido | Objetivo |
| --- | --- | --- |
| [`docs/arquitectura`](docs/arquitectura/README.md) | Componentes, flujo TO-BE, máquina de estados, modelo de dominio | OE1 |
| [`docs/gobernanza`](docs/gobernanza) | Roles, matriz de permisos, clasificación de datos | OE1 |
| [`docs/adr`](docs/adr/README.md) | Decisiones de arquitectura | OE1 |
| [`packages/api-contract`](packages/api-contract/README.md) | OpenAPI v1 y esquemas de eventos | OE1 |
| [`services/idp`](services/idp/README.md) | Motor de procesamiento inteligente de documentos (Python) | OE2 |
| [`packages/contracts`](packages/contracts/README.md) | Smart contracts (Solidity + Foundry) | OE3 |
| [`apps/api`](apps/api/README.md) | API del módulo (NestJS + Prisma) | OE2 a OE4 |
| [`apps/oracle`](apps/oracle/README.md) | Microservicio oráculo | OE4 |
| [`packages/sdk`](packages/sdk/README.md) | SDK TypeScript para la plataforma | OE4 |
| [`infra`](infra/docker-compose.yml) | Docker Compose local; red Besu QBFT y Blockscout en [`infra/besu`](infra/besu/README.md) | Todos |

## Inicio rápido

Requisitos: Node 22, pnpm 10, Docker.

```bash
pnpm install
cp .env.example .env
pnpm infra:up                                  # PostgreSQL + Redis
pnpm --filter @gobernanza/api-contract lint    # valida el contrato OpenAPI
pnpm --filter @gobernanza/api-contract test    # valida los esquemas de eventos
pnpm red:generar && pnpm red:iniciar           # red Besu QBFT de 4 nodos (requiere uv)
pnpm red:desplegar                             # contratos en la red local
```

## Estado

- [x] OE1: arquitectura, gobernanza, ADRs, contrato de API v1
- [ ] OE2: motor IA
- [ ] OE3: smart contracts (contratos base y red Besu QBFT listos; falta integrar con el oráculo)
- [ ] OE4: oráculo, integración y pruebas
