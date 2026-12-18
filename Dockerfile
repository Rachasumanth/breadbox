# Breadbox all-in-one image: API + built web UI + AVR/ESP32 compilers + CAD worker
FROM node:24-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl python3 python3-pip python3-venv git \
  && rm -rf /var/lib/apt/lists/*

# Python CAD/DFM worker dependencies (build123d + trimesh)
RUN pip3 install --break-system-packages --no-cache-dir build123d trimesh numpy

# arduino-cli + cores/libraries
RUN curl -fsSL https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh | BINDIR=/usr/local/bin sh \
  && arduino-cli core update-index --additional-urls https://espressif.github.io/arduino-esp32/package_esp32_index.json \
  && arduino-cli core install arduino:avr \
  && arduino-cli core install esp32:esp32 --additional-urls https://espressif.github.io/arduino-esp32/package_esp32_index.json \
  && arduino-cli lib install "Servo" "Adafruit GFX Library" "Adafruit SSD1306" "DHT sensor library" "LiquidCrystal I2C"

WORKDIR /app
COPY package*.json ./
COPY packages/*/package.json packages/
COPY apps/*/package.json apps/
COPY cloud/*/package.json cloud/
RUN npm ci

COPY . .
RUN npm run build:web

ENV API_PORT=4311
EXPOSE 4311
CMD ["npm", "run", "start:api"]
