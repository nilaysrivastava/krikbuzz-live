# Builds the page.
FROM node:22-slim AS web
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
COPY packages/engine/package.json packages/engine/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @krikbuzz/web --ignore-scripts --no-audit --no-fund
COPY packages/engine/src packages/engine/src
COPY apps/web apps/web
RUN npm run build

# Installs only what the server needs to run.
FROM node:22-slim AS server
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/engine/package.json packages/engine/
COPY apps/server/package.json apps/server/
RUN npm ci --workspace @krikbuzz/server --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=server /app ./
COPY packages/engine/src packages/engine/src
COPY apps/server/src apps/server/src
COPY --from=web /app/apps/web/dist apps/web/dist
# Runs as an ordinary user that cannot change the app's own files.
USER node
EXPOSE 3000
HEALTHCHECK --interval=5s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# Node runs the TypeScript directly, so errors point at the real source lines.
CMD ["node", "--disable-warning=ExperimentalWarning", "--max-old-space-size=384", "apps/server/src/index.ts"]
