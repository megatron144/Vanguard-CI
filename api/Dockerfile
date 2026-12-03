# Build stage
FROM node:20-alpine AS deps
WORKDIR /app/api
COPY api/package.json api/package-lock.json ./
RUN npm ci --omit=dev

# Production stage
FROM node:20-alpine AS runtime
RUN apk add --no-cache git ca-certificates \
    && addgroup -g 10001 -S vanguard \
    && adduser -u 10001 -S -G vanguard -H -D vanguard

WORKDIR /app/api
ENV NODE_ENV=production \
    PORT=4000

COPY --from=deps /app/api/node_modules ./node_modules
COPY api/package.json ./package.json
COPY api/src ./src
COPY api/scripts ./scripts
COPY shared/rules.json /app/shared/rules.json
COPY worker/src /app/worker-src

# Allow /app/worker-src to resolve shared dependencies from /app/api/node_modules
RUN ln -s /app/api/node_modules /app/node_modules && chown -R 10001:10001 /app

USER 10001:10001
EXPOSE 4000

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/server.js"]
