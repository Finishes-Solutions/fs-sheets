# Local development image for Sheets (Node 24 + Python/openpyxl for Excel import/export)
FROM node:24-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-pip socat \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements-excel.txt ./
RUN pip3 install --no-cache-dir --break-system-packages -r requirements-excel.txt
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# The app listens on loopback only (4318); socat forwards the published port (4317) to it,
# so the app sees every request as coming from this computer: no access code needed.
ENV PORT=4318 \
    SHEETS_APP_URL=http://localhost:4317 \
    PYTHON_BIN=python3
EXPOSE 4317
CMD ["sh", "-c", "socat TCP-LISTEN:4317,fork,reuseaddr TCP:127.0.0.1:4318 & exec npm run dev"]
