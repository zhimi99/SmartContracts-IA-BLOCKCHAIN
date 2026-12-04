# SmartContracts IA + Blockchain

**Módulo de Gobernanza Digital para la Validación y Contratación Inteligente de Arrendamientos** mediante Inteligencia Artificial y Blockchain, con el grupo de investigación GIHP4C, para la ciudad satélite BEMANI.

Trabajo de titulación de la Maestría en Transformación Digital e Innovación. Autor: Ing. Christian Zhiminaicela Segarra (Smartuz). Tutor: Ing. Gustavo Bravo Quezada.

## Qué hace

1. Las partes de un arriendo suben sus documentos (cédula, contrato, rol de pagos, certificado de propiedad, planilla de servicios).
2. Un motor de IA (OpenCV, PaddleOCR, VLM, PyTorch) los clasifica, extrae sus datos y los valida.
3. Un oráculo certifica los documentos aprobados en una red Hyperledger Besu mediante atestaciones EAS.
4. Un contrato inteligente en Solidity registra cada contrato aprobado en la cadena: términos, firmas de ambas partes, activación y terminación. El módulo de pagos (depósito en garantía, pagos, mora y liquidación) está implementado pero apagado por defecto, como trabajo futuro ([ADR 0030](docs/adr/0030-cadena-como-registro-y-pagos-como-trabajo-futuro.md)).

Ningún dato personal se guarda on-chain (LOPDP). El módulo se integra a la plataforma existente (React + Vite, Next.js, Supabase) por API REST y webhooks.

## Estructura

| Ruta | Contenido | Objetivo |
| --- | --- | --- |
| [`docs/arquitectura`](docs/arquitectura/README.md) | Componentes, flujo TO-BE, máquina de estados, modelo de dominio | OE1 |
| [`docs/gobernanza`](docs/gobernanza) | Roles, matriz de permisos, clasificación de datos | OE1 |
| [`docs/seguridad`](docs/seguridad/firma-del-oraculo.md) | Custodia de la clave del oráculo, operación y trabajo futuro con KMS/HSM | OE4 |
| [`docs/adr`](docs/adr/README.md) | Decisiones de arquitectura | OE1 |
| [`packages/api-contract`](packages/api-contract/README.md) | OpenAPI v1 y esquemas de eventos | OE1 |
| [`services/idp`](services/idp/README.md) | Motor de procesamiento inteligente de documentos (Python) | OE2 |
| [`services/firmante-vault`](services/firmante-vault/README.md) | Plugin de Vault que custodia la clave del oráculo y firma sus transacciones secp256k1 (Go) | OE4 |
| [`packages/contracts`](packages/contracts/README.md) | Smart contracts (Solidity + Foundry) | OE3 |
| [`apps/api`](apps/api/README.md) | API del módulo: expedientes, documentos validados por el IDP y atestados por el oráculo, contratos on-chain (pagos opcionales), webhooks firmados (NestJS + Prisma) | OE4 |
| [`apps/oracle`](apps/oracle/README.md) | Microservicio oráculo: atestaciones EAS y operaciones del arriendo en el `LeaseManager`, idempotentes (TypeScript + viem) | OE4 |
| [`packages/sdk`](packages/sdk/README.md) | SDK TypeScript para la plataforma: cliente tipado generado del contrato, tokens de servicio y verificación de webhooks | OE4 |
| [`packages/ui`](packages/ui/README.md) | Módulo React montable en el frontend de BEMANI: expedientes, resultado de la IA, revisión humana, contrato on-chain, pagos (si están habilitados), verificación pública y auditoría (React + Tailwind + Lucide) | OE4 |
| [`apps/web`](apps/web/README.md) | Consola de demostración del ecosistema: monta el módulo con la pila local o con un simulador en el navegador. Publicada en modo simulado en <https://gobernanza-bemani.vercel.app> | OE4 |
| [`infra`](infra/docker-compose.yml) | Pila local de punta a punta con Supabase en [`infra/local`](infra/local/README.md); PostgreSQL y Redis de desarrollo; red Besu QBFT y Blockscout en [`infra/besu`](infra/besu/README.md); API Gateway Traefik con la pila de la API en [`infra/gateway`](infra/gateway/README.md); Vault con la cuenta del oráculo en [`infra/vault`](infra/vault/README.md) | Todos |
| [`pruebas`](pruebas/README.md) | Pruebas de carga, estrés, picos y seguridad (k6, OWASP ZAP, openssl); resultados en [`docs/pruebas`](docs/pruebas/README.md) | OE4 |

## Inicio rápido

La forma de probar todo el módulo en un equipo es la **pila local de punta a punta** ([`infra/local`](infra/local/README.md)). Incluye Supabase local, la API, el motor IDP con IA real, el oráculo y la red Besu, y trae un flujo de demostración. En Windows se ejecuta dentro de WSL2 con Docker Desktop.

Requisitos: Docker, Node 22, pnpm 10, uv y Foundry.

```bash
pnpm install
pnpm red:generar && pnpm red:iniciar && pnpm red:desplegar   # red Besu QBFT y contratos
ANTHROPIC_API_KEY=... infra/local/local.sh preparar         # Supabase local, usuarios de prueba y .env.local
infra/local/local.sh iniciar                                 # API, IDP y oráculo
infra/local/local.sh demo --corpus <corpus sintético>        # expediente → IA → EAS → contrato (→ pago, con el módulo de pagos)
```

Para verlo desde el navegador, con cada rol, levanta la consola web ([`apps/web`](apps/web/README.md)): `pnpm --filter @gobernanza/web dev`. Sin la pila, la consola abre en modo simulado.

Para trabajar en un servicio por separado, consulta su README. La API y el oráculo no leen `.env` por sí solos: exporta las variables antes (`set -a; source .env; set +a`) o usa la pila local. Las pruebas y validaciones del contrato de la API son:

```bash
pnpm --filter @gobernanza/api-contract lint    # valida el contrato OpenAPI
pnpm --filter @gobernanza/api-contract test    # valida los esquemas de eventos
```

Para la pila completa detrás del API Gateway (HTTPS en :8443) y sus pruebas, ver [`infra/gateway`](infra/gateway/README.md) y [`pruebas`](pruebas/README.md).

## Estado

- [x] OE1: arquitectura, gobernanza, ADRs, contrato de API v1 (v0.1.0)
- [ ] OE2: motor IA (IDP base en v0.2.0; corpus sintético, forense y MLflow en v0.10.0; clasificador y NER en v0.11.0; falta el modelo afinado y la evaluación con documentos reales)
- [x] OE3: smart contracts y red Besu QBFT con permisionamiento (v0.2.0)
- [x] OE4: oráculo, integración y pruebas (oráculo de atestaciones en v0.3.0; revisión humana y revocación en v0.4.0; operaciones del arriendo en v0.5.0; API de integración con documentos de punta a punta en v0.6.0; contratos y pagos en la API y SDK en v0.7.0; API Gateway y pruebas de carga, estrés y seguridad en v0.8.0; cuenta del oráculo en Vault en v0.9.0; módulo React montable y consola de demostración en v0.13.0)

## Versiones

El módulo usa [Versionado Semántico](https://semver.org/lang/es/) con una sola versión para todo el repositorio ([ADR 0013](docs/adr/0013-versionado-y-publicacion.md)). Los cambios de cada versión están en el [CHANGELOG](CHANGELOG.md) y cada una se publica en [Releases](https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN/releases).

1. Cada PR con un cambio visible añade su entrada en la sección «Sin publicar» del CHANGELOG.
2. Para publicar, un PR ejecuta `pnpm version:preparar X.Y.Z`.
3. Al fusionarlo en `main`, el workflow «Publicación» crea el tag `vX.Y.Z` y el GitHub Release con sus notas.
