# syntax=docker/dockerfile:1

# ---------- Étape 1 : dépendances de production ----------
FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# ---------- Étape 2 : image finale minimale ----------
FROM node:20-alpine AS runtime
ARG GIT_COMMIT=local
ARG BUILD_DATE
LABEL org.opencontainers.image.title="taskflow" \
      org.opencontainers.image.description="Application web de démonstration CI/CD" \
      org.opencontainers.image.revision="${GIT_COMMIT}" \
      org.opencontainers.image.created="${BUILD_DATE}"

ENV NODE_ENV=production \
    PORT=3000 \
    GIT_COMMIT=${GIT_COMMIT} \
    BUILD_DATE=${BUILD_DATE}

# Durcissement : correctifs de sécurité Alpine, et suppression de npm/yarn/corepack,
# inutiles à l'exécution (et source de failles signalées par Trivy).
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
           /opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg

WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY public ./public

# Exécution en utilisateur non-root (l'image node fournit l'utilisateur "node")
USER node
EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1

CMD ["node", "src/server.js"]
