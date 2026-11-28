# Video Studio: UI, API and the agent in one container. Renders run inside it too
# (Remotion and HyperFrames bring their own headless Chrome; the libraries it needs are below).
FROM node:26-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg git ca-certificates \
      libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 \
      libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2 libpango-1.0-0 \
      libcairo2 libx11-6 libxext6 libxcb1 fonts-liberation fonts-noto-color-emoji \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --no-audit --no-fund

COPY . .
RUN npm run build && mkdir -p projects data && chown -R node:node /app

USER node
# The HyperFrames CLI the studio uses for new projects, with its headless Chrome, so the first
# project and render do not download them (keep in step with HYPERFRAMES_VERSION in server/src/config.ts).
ARG HYPERFRAMES_VERSION=0.8.153
# Best effort: without network the first render downloads them instead.
RUN npx --yes hyperframes@${HYPERFRAMES_VERSION} browser ensure || echo "HyperFrames prefetch skipped"
ENV STUDIO_HOST=0.0.0.0 STUDIO_PORT=8420
EXPOSE 8420
VOLUME ["/app/projects", "/app/data"]
CMD ["npm", "run", "start", "-w", "server"]
