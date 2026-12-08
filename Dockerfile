# Stage 1: Build frontend assets
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY index.html vite.config.js ./
COPY src ./src
RUN npm run build

# Stage 2: Minimal production runtime (zero runtime npm dependencies required for server)
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3080

COPY package.json ./
COPY server ./server
COPY --from=builder /app/dist ./dist

RUN mkdir -p /app/data && chmod 700 /app/data && chown -R node:node /app

USER node
EXPOSE 3080
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3080/api/health || exit 1

CMD ["node", "server/prodServer.js"]
