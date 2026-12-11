# Etapa 1: Build do frontend (HTML + CSS + TS + Three.js)
FROM node:24-alpine AS frontend
WORKDIR /src/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Etapa 2: Build do backend Go
FROM golang:1.26-alpine AS backend
WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/magic-cube ./cmd/server

# Etapa 3: Imagem final mínima
FROM alpine:3.21
RUN apk add --no-cache ca-certificates tzdata
WORKDIR /app
COPY --from=backend /out/magic-cube /app/magic-cube
COPY --from=frontend /src/frontend/dist /app/dist

ENV LISTEN_ADDR=:8080 \
    STATIC_DIR=/app/dist \
    DB_PATH=/data/magic-cube.db \
    GAME_TZ=America/Sao_Paulo

VOLUME ["/data"]
EXPOSE 8080

ENTRYPOINT ["/app/magic-cube"]
