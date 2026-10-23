# Imagen de la API del módulo. Contexto: raíz del monorepo (depende de packages/api-contract).
#   docker build -f apps/api/Dockerfile -t gobernanza-api .
# Migraciones antes de arrancar una versión nueva: docker run --rm --env-file .env gobernanza-api npm run migrar
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable

FROM base AS build
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY packages/api-contract/package.json packages/api-contract/
RUN pnpm install --frozen-lockfile --filter @gobernanza/api...
COPY packages/api-contract packages/api-contract
COPY apps/api apps/api
RUN pnpm --filter @gobernanza/api build \
 && pnpm --filter @gobernanza/api deploy --prod --legacy /salida

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /salida/package.json ./
COPY --from=build /salida/node_modules node_modules
COPY --from=build /repo/apps/api/dist dist
COPY --from=build /repo/apps/api/prisma prisma
COPY --from=build /repo/apps/api/prisma.config.ts ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.API_PUERTO||3000)+'/salud').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/src/main.js"]
