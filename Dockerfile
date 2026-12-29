# FRAX player: client (vite build) + server (Fastify) in one image.
#   docker build -t frax-player .
#   docker run -p 3000:3000 -e DATABASE_URL=mariadb://… -v /path/to/flacs:/audio:ro -v /path/to/data:/data frax-player

# ---- build: type-check + client bundle
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- runtime: Node runs server/*.ts directly; ffmpeg slices the FLAC files
FROM node:24-alpine
RUN apk add --no-cache ffmpeg
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    AUDIO_DIR=/audio \
    AMBIANCE_FILE=ambiance.flac \
    LINE_FILE=line.flac \
    SETLIST_FILE=/data/setlist.json \
    CACHE_DIR=/data/cache \
    START_DATE=2025-08-08T16:30:00+02:00 \
    STATIC_DIR=/app/dist \
    FFMPEG=ffmpeg \
    FFPROBE=ffprobe
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY --from=build /app/dist ./dist
# /data: spectrum cache, and the legacy setlist.json imported once into the database.
RUN mkdir -p /data && chown node:node /data
VOLUME ["/audio", "/data"]
EXPOSE 3000
USER node
CMD ["node", "server/index.ts"]
