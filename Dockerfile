FROM ghcr.io/openai/tunnel-client:v0.0.23 AS tunnel

FROM node:24-bookworm-slim AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build
RUN npm prune --omit=dev

FROM node:24-bookworm-slim

WORKDIR /app

COPY --from=builder --chown=node:node /app /app
COPY --from=tunnel /usr/bin/tunnel-client /usr/local/bin/tunnel-client

ENV NODE_ENV=production
ENV MCP_COMMAND="node --import dotenv/config /app/dist/index.js"

USER node

ENTRYPOINT ["/usr/local/bin/tunnel-client"]
CMD ["run"]
