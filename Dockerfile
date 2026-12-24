FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app

# Install des dependances : le lockfile evite de re-resoudre 150 paquets
# (source principale des echecs reseau pendant le build). En cas de lockfile
# desynchronise, on retombe sur npm install.
COPY package.json package-lock.json* .npmrc ./
RUN npm ci --omit=dev --legacy-peer-deps --no-audit --no-fund \
 || npm install --omit=dev --legacy-peer-deps --no-audit --no-fund

COPY . .

# Chromium système pour Skweby Chromium (Playwright) — facultatif : le serveur
# démarre sans, /pw/* répond alors un message clair (503).
RUN apk add --no-cache chromium || true

ENV PORT=3000
EXPOSE 3000

CMD ["node", "index.js"]
