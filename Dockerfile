# syntax=docker/dockerfile:1.6

# ---------- deps ----------
FROM node:20-bookworm-slim AS deps
WORKDIR /app

# Prisma needs OpenSSL + CA certs at runtime
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev --ignore-scripts

# ---------- builder (generate Prisma client) ----------
FROM node:20-bookworm-slim AS builder
WORKDIR /app

RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json* ./
RUN npm ci --ignore-scripts

COPY prisma ./prisma
RUN npx prisma generate

# ---------- runtime ----------
FROM node:20-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Production node_modules
COPY --from=deps    /app/node_modules ./node_modules
# Generated Prisma client overlays the deps node_modules
COPY --from=builder /app/node_modules/@prisma     ./node_modules/@prisma
COPY --from=builder /app/node_modules/.prisma     ./node_modules/.prisma

COPY package.json package-lock.json* ./
COPY prisma       ./prisma
COPY src          ./src
COPY scripts      ./scripts
COPY server.js    ./server.js
COPY docker-entrypoint.sh ./docker-entrypoint.sh
RUN chmod +x ./docker-entrypoint.sh

EXPOSE 5001

ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["node", "server.js"]
