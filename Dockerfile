# The whole shop in one image: the server, which also sends the pages.

FROM node:26-alpine AS build
WORKDIR /shop
# First only what decides which packages are needed, so that Docker keeps them until that changes.
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
COPY shared/package.json shared/
RUN npm ci --no-audit --no-fund
COPY tsconfig.base.json ./
COPY shared shared
COPY backend backend
COPY frontend frontend
RUN npm run build

FROM node:26-alpine AS packages
WORKDIR /shop
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY shared/package.json shared/
RUN npm ci --omit=dev --workspace backend --no-audit --no-fund

FROM node:26-alpine
ENV NODE_ENV=production PORT=8080 STORAGE_FOLDER=/data/files
WORKDIR /shop
COPY --from=packages /shop/node_modules node_modules
COPY package.json ./
COPY backend/package.json backend/
COPY backend/seed/images backend/seed/images
COPY --from=build /shop/backend/dist backend/dist
COPY --from=build /shop/frontend/dist frontend/dist
# The only place where the shop writes. A new volume at this place gets the same owner. Without a volume in the command that starts the
# container, Docker makes one, so the pictures are never in the container itself.
RUN install -d -o node -g node /data/files
VOLUME /data/files
# A user without rights, who cannot change the files of the program either.
USER node
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --start-interval=1s \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/health/ready`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--enable-source-maps", "backend/dist/main.js"]
