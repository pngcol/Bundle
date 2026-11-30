FROM node:22-alpine
RUN apk add --no-cache openssl

WORKDIR /app

# Base de datos de sesiones: monta un volumen persistente en /data.
ENV DATABASE_URL="file:/data/sessions.sqlite"

COPY package.json package-lock.json* ./
COPY prisma ./prisma

# Instala todo (incluye herramientas de build), compila y luego quita lo de desarrollo.
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

COPY . .

RUN npx prisma generate && npm run build && npm prune --omit=dev && npm cache clean --force

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

# Aplica migraciones de la base de datos y arranca el servidor.
CMD ["npm", "run", "docker-start"]
