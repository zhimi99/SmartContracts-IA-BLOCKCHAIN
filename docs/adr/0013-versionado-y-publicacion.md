# ADR 0013: Versionado semántico único y publicación automática con tags y GitHub Releases

- Estado: Aceptada
- Fecha: 2026-10-23

## Contexto

Cada entrega a `main` debe quedar publicada como una versión identificable, con notas que se puedan citar en la tesis y en la integración con la plataforma existente. El monorepo se entrega como un solo sistema: los paquetes son privados y no se publican en npm ni en PyPI.

## Decisión

- **Una sola versión para todo el módulo**, con [SemVer 2.0.0](https://semver.org/lang/es/), declarada en el `package.json` raíz.
  - Mientras dure el desarrollo de la tesis se usa `0.y.z`: sube la versión menor con cada entrega de un objetivo o incremento funcional y la de parche con las correcciones.
  - La `1.0.0` se publica con el OE4 terminado y el piloto validado.
- **Registro de cambios** en `CHANGELOG.md`, en español y con el formato [Keep a Changelog 1.1.0](https://keepachangelog.com/es-ES/1.1.0/). Cada PR con un cambio visible añade su entrada en la sección «Sin publicar».
- **Publicación**:
  1. Un PR de versión ejecuta `pnpm version:preparar X.Y.Z`, que mueve «Sin publicar» a la sección `[X.Y.Z]` con la fecha, actualiza los enlaces de comparación y la versión del `package.json`.
  2. Al llegar a `main` una versión nueva del `package.json`, el workflow `Publicación` crea el tag anotado `vX.Y.Z` en ese commit y el GitHub Release con las notas de esa sección. Los pushes que no cambian la versión no publican nada.
  3. A mano (`workflow_dispatch`) se publica una versión del CHANGELOG en un commit dado o se reescriben las notas de un release existente.
- El job de CI «Versionado» prueba `scripts/version.mjs` y valida que el CHANGELOG sea coherente con la versión declarada.
- Versiones independientes que no cambian con el módulo:
  - el contrato de API, versionado por la ruta `/v1` y el `info.version` de `openapi.yaml`;
  - la política de decisión del motor IDP, que viaja en el `modelVersion` firmado.
- Versiones iniciales: `0.1.0` es el OE1, publicada a mano sobre el merge del PR #1. `0.2.0` reúne la base del OE2 y el OE3.

## Alternativas descartadas

- **release-please**: genera las notas desde Conventional Commits en inglés y necesita que GitHub Actions pueda abrir PRs en el repositorio. Las notas de la tesis se redactan a mano y en español.
- **Changesets**: versiona cada paquete por separado y está pensado para publicar en npm. Aquí todo el sistema comparte una versión.
- **Releases manuales sin registro de cambios**: no dejan una trazabilidad que se pueda revisar en el repositorio.

## Consecuencias

- Cada entrega tiene un tag, un release y notas versionadas en el repositorio, enlazables desde el documento de tesis.
- Cada PR suma un paso: actualizar el CHANGELOG. La plantilla de PR lo recuerda.
- Si se adopta Conventional Commits más adelante, se puede migrar a release-please conservando este CHANGELOG.
