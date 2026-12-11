FROM node:20-slim

WORKDIR /app

# Installe les outils de compilation de base au cas où un paquet en aurait besoin
RUN apt-get update && apt-get install -y python3 make g++ && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm install --omit=dev --legacy-peer-deps

COPY . .

EXPOSE 3000

CMD ["node", "index.js"]
