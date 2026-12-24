FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json vite.config.ts index.html ./
COPY public ./public
COPY server ./server
COPY src ./src
RUN npm run build

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    git openssh-client unzip ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && git config --global --add safe.directory /data/notes
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY --from=build /app/dist ./dist

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4321
ENV NOTES_ROOT=/data/notes
EXPOSE 4321
CMD ["node", "server/index.mjs"]
