# The relay as one small container. Endpoints, project and limits come from the environment
# (see docs/RELAY.md); nothing about a real server is baked in.
# It runs compiled JavaScript: Node's type stripper stays loaded and holds about 28 MiB.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist ./dist

USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD base="${RELAY_BASE_PATH:-/v1/relay}"; wget -qO- "http://127.0.0.1:${RELAY_PORT:-8080}${base%/}/health" > /dev/null || exit 1
CMD ["node", "dist/main.js"]
