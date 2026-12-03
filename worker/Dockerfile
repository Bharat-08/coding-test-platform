# Build from the repository root: docker build -f worker/Dockerfile .
FROM node:22-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production TMPDIR=/var/lib/coding-platform/workspaces
WORKDIR /app
RUN mkdir -p /var/lib/coding-platform/workspaces && chmod 0700 /var/lib/coding-platform/workspaces
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json ./
COPY backend/src ./backend/src
COPY worker/src ./worker/src
# This trusted controller needs the host Docker socket and a same-path workspace
# bind mount. Candidate containers are separately restricted by executor.js.
CMD ["node", "worker/src/worker.js"]
