FROM oven/bun:1.5 AS web
WORKDIR /src
COPY frontend/package.json frontend/bun.lock ./
RUN bun install --frozen-lockfile
COPY frontend/ ./
RUN bun run build

FROM golang:1.27-alpine AS server
WORKDIR /src
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /server ./cmd/server

FROM alpine:3
RUN apk add --no-cache ca-certificates
COPY --from=server /server /server
COPY --from=web /src/dist /web
# The memory limit makes the server tidy up in time. Blueprints are read in a process of their
# own that has another one, see backend/internal/unpack.
ENV STATIC_DIR=/web LISTEN_ADDR=0.0.0.0:8090 GOMEMLIMIT=250MiB
USER nobody
EXPOSE 8090
ENTRYPOINT ["/server"]
