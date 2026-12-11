
FROM node:20-slim

WORKDIR /app

# Outils de compilation
RUN apt-get update && apt-get install -y python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

# Utiliser le registre officiel npm
RUN npm config set registry https://registry.npmjs.org/

COPY package*.json ./

# Installer les dépendances
RUN npm install --omit=dev --legacy-peer-deps --registry=https://registry.npmjs.org/

COPY . .

EXPOSE 3000

CMD ["node", "index.js"]
