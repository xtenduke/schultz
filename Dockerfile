FROM node:24-alpine AS builder

WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-alpine AS runtime

RUN apk add --no-cache git bash github-cli

# Install claude CLI
RUN npm install -g @anthropic-ai/claude-code

WORKDIR /app

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY package*.json ./

RUN mkdir -p /tmp/schultz \
    && adduser -D -u 1001 agent \
    && chown -R agent:agent /app /tmp/schultz

USER agent

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD pgrep -f "node dist/main" || exit 1

CMD ["node", "dist/main.js"]
