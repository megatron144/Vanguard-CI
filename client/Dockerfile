# Build stage
FROM node:20-alpine AS build
WORKDIR /app/client
ARG VITE_API_URL=
ENV VITE_API_URL=${VITE_API_URL}
COPY client/package.json client/package-lock.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

# Production stage (unprivileged nginx on port 8080, read-only rootfs safe)
FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
COPY client/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /app/client/dist /usr/share/nginx/html

USER 101
EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/ || exit 1
