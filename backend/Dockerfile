# Build from the repository root: docker build -f backend/Dockerfile .
FROM node:22-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json package-lock.json ./
COPY backend/src ./backend/src
COPY database ./database
USER node
EXPOSE 3000
CMD ["node", "backend/src/server.js"]
