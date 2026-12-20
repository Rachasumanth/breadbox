# Breadbox all-in-one image: API + built web UI + AVR/ESP32 compilers + CAD worker

# ── Stage 1: Install workspace deps and build the web UI ────────────────────
FROM node:24-bookworm-slim AS builder

WORKDIR /app

# Copy root and every workspace manifest preserving directory structure for layer caching
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY backend/agent-runtime/package.json backend/agent-runtime/
COPY cloud/agent-service/package.json cloud/agent-service/
COPY cloud/mcp-server/package.json cloud/mcp-server/
COPY packages/artifacts/package.json packages/artifacts/
COPY packages/breadbox-agent-sdk/package.json packages/breadbox-agent-sdk/
COPY packages/cad/package.json packages/cad/
COPY packages/catalog/package.json packages/catalog/
COPY packages/collab/package.json packages/collab/
COPY packages/digital-twin/package.json packages/digital-twin/
COPY packages/flash/package.json packages/flash/
COPY packages/physics/package.json packages/physics/
COPY packages/projects/package.json packages/projects/
COPY packages/schema/package.json packages/schema/
COPY packages/sim/package.json packages/sim/
COPY packages/sourcing/package.json packages/sourcing/
COPY packages/telemetry/package.json packages/telemetry/
COPY packages/tool-registry/package.json packages/tool-registry/
COPY packages/verifiers/package.json packages/verifiers/

RUN npm ci --no-audit --no-fund

COPY . .
RUN npm run build:web

# ── Stage 2: Hardened non-root runtime image ────────────────────────────────
FROM node:24-bookworm-slim AS runtime

SHELL ["/bin/bash", "-eo", "pipefail", "-c"]

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl python3 python3-pip python3-venv git \
  && rm -rf /var/lib/apt/lists/*

# Python CAD/DFM worker dependencies (build123d + trimesh)
RUN pip3 install --break-system-packages --no-cache-dir build123d trimesh numpy

# Install arduino-cli binary system-wide
RUN curl -fsSL https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh | BINDIR=/usr/local/bin sh

# Create dedicated non-root runtime user (uid/gid 10001)
RUN groupadd --system --gid 10001 breadbox \
  && useradd --system --uid 10001 --gid breadbox --create-home --home-dir /home/breadbox --shell /usr/sbin/nologin breadbox

# Install Arduino cores and libraries as the non-root user so ~/.arduino15 and avr-size work at runtime
USER breadbox
ENV HOME=/home/breadbox
RUN arduino-cli core update-index --additional-urls https://espressif.github.io/arduino-esp32/package_esp32_index.json \
  && arduino-cli core install arduino:avr \
  && arduino-cli core install esp32:esp32 --additional-urls https://espressif.github.io/arduino-esp32/package_esp32_index.json \
  && arduino-cli lib install "Servo" "Adafruit GFX Library" "Adafruit SSD1306" "DHT sensor library" "LiquidCrystal I2C" \
  && rm -rf /home/breadbox/.arduino15/staging

# Copy built app and dependencies owned by non-root user
USER root
WORKDIR /app
RUN mkdir -p /app/.data && chown breadbox:breadbox /app /app/.data
COPY --from=builder --chown=breadbox:breadbox /app /app

USER breadbox

ENV NODE_ENV=production \
    API_PORT=4311 \
    LOG_LEVEL=info \
    BREADBOX_ARDUINO_CLI=/usr/local/bin/arduino-cli \
    BREADBOX_PYTHON=python3 \
    AGENT_ALLOW_EXTERNAL_TOOLS=false \
    ALLOW_LOCAL_SKILL_URLS=false

EXPOSE 4311
STOPSIGNAL SIGTERM

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "const p = process.env.API_PORT || '4311'; fetch('http://127.0.0.1:' + p + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1));"

# Invoke tsx directly (no npm wrapper) so SIGTERM reaches the server for graceful shutdown
CMD ["./node_modules/.bin/tsx", "apps/api/src/server.ts"]
