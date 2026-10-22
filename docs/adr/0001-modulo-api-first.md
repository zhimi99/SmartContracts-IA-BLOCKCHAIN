# ADR 0001: Módulo API-first independiente

- Estado: Aceptada
- Fecha: 2026-10-22

## Contexto

La plataforma existente es un monolito en dos repositorios (frontend React + Vite, backend Next.js como API, PostgreSQL/Supabase con Prisma). El módulo necesita Python para IA, una red blockchain y colas, que no encajan dentro de una API de Next.js.

## Decisión

El módulo se construye como un servicio independiente que expone una API REST versionada (`/v1`) y webhooks. La UI del módulo vive dentro del frontend existente y consume la API mediante un SDK TypeScript generado desde OpenAPI. El módulo nunca accede a las tablas de la plataforma.

## Alternativas descartadas

- Código dentro del monolito: acopla el ciclo de la tesis al de la app y no soporta Python ni Besu.
- Frontend propio del módulo: duplica la experiencia de usuario y el mantenimiento.

## Consecuencias

- Despliegue, escalado y métricas propias del módulo.
- Requiere autenticación entre servicios, versionado de la API y pruebas de contrato.
- Reutilizable para otros clientes de Smartuz.
