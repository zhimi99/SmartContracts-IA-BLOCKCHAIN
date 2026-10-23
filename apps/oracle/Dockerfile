# Imagen del oráculo. Contexto: raíz del monorepo (depende de packages/api-contract).
#   docker build -f apps/oracle/Dockerfile -t gobernanza-oraculo .
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable

FROM base AS build
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/oracle/package.json apps/oracle/
COPY packages/api-contract/package.json packages/api-contract/
RUN pnpm install --frozen-lockfile --filter @gobernanza/oracle...
COPY packages/api-contract packages/api-contract
COPY apps/oracle apps/oracle
RUN pnpm --filter @gobernanza/oracle build \
 && pnpm --filter @gobernanza/oracle deploy --prod --legacy /salida

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /salida/package.json ./
COPY --from=build /salida/node_modules node_modules
COPY --from=build /repo/apps/oracle/dist dist
COPY --from=build /repo/apps/oracle/migraciones migraciones
USER node
EXPOSE 8081
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.ORACULO_PUERTO||8081)+'/salud').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/main.js"]
