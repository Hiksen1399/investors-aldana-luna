# SPEC-004 · Imagen del backend. Se construye desde la RAÍZ del repo (npm workspaces):
#   docker build -f backend/Dockerfile -t mi-portafolio-api .
# En Railway: variable RAILWAY_DOCKERFILE_PATH=backend/Dockerfile
FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app

COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --workspace backend --no-audit --no-fund

COPY backend/ backend/
RUN npm run db:generate -w backend && npm run build -w backend

ENV NODE_ENV=production
WORKDIR /app/backend
USER node
# Aplica las migraciones pendientes y, solo si salen bien, arranca la API.
CMD ["sh", "-c", "../node_modules/.bin/prisma migrate deploy && exec node dist/server.js"]
