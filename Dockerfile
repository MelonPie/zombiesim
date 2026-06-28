# Single-stage: build the Vite client, then run the Node server which serves
# the built client (dist/) and handles WebSocket connections on the same port.
FROM node:20-alpine

WORKDIR /app

# Install dependencies first for layer caching.
COPY package.json package-lock.json* ./
RUN npm install

# Copy source.
COPY . .

# Build the client under the deployment path prefix (e.g. /zombiesim).
ARG VITE_BASE_PATH=/
ENV VITE_BASE_PATH=${VITE_BASE_PATH}
RUN npm run build

# Persisted world snapshot lives here (mounted as a volume in compose).
RUN mkdir -p /app/data

EXPOSE 8080
ENV PORT=8080

CMD ["node", "server/index.js"]
