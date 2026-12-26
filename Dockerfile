# LeadForge online (Railway). On your Mac you still just run `npm run dev`.
FROM node:22-bookworm-slim
WORKDIR /app
# better-sqlite3 needs these only if no ready-made build fits.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build
ENV NODE_ENV=production \
    LEADFORGE_ONLINE=1 \
    LEADFORGE_DATA_DIR=/data \
    LEADFORGE_DB=/data/leadforge.db \
    LEADFORGE_TOKEN_FILE=/data/hermes-token.txt
EXPOSE 8080
CMD ["npx", "tsx", "server/index.ts"]
