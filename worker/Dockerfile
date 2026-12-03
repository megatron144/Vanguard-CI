# Build stage
FROM node:20-alpine AS deps
WORKDIR /app/worker
COPY worker/package.json worker/package-lock.json ./
RUN npm ci --omit=dev

# Production stage
FROM node:20-alpine AS runtime
RUN apk add --no-cache git ca-certificates \
    && addgroup -g 10001 -S vanguard \
    && adduser -u 10001 -S -G vanguard -H -D vanguard

WORKDIR /app/worker
ENV NODE_ENV=production \
    WORKER_METRICS_PORT=4100

COPY --from=deps /app/worker/node_modules ./node_modules
COPY worker/package.json ./package.json
COPY worker/src ./src
COPY shared/rules.json /app/shared/rules.json

RUN chown -R 10001:10001 /app

USER 10001:10001
EXPOSE 4100

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4100/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/index.js"]
