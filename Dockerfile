# Production-style image for TrustVault.
# Build:  docker build -t trustvault .
# Run:    docker run --env-file .env -p 4000:4000 -v trustvault-files:/data/storage trustvault
#
# This single-stage image keeps the Prisma CLI available so the container can
# apply migrations on start. For a smaller runtime image, move `prisma` to
# dependencies and copy the generated client from a build stage.

FROM node:22-alpine

WORKDIR /app

RUN apk add --no-cache openssl

COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci

COPY client ./client
COPY src ./src
COPY scripts ./scripts

# Build the React SPA into client/dist.
RUN npm --prefix client ci && npm run build

ENV NODE_ENV=production
ENV PORT=4000
EXPOSE 4000

# Migrations are idempotent. The seed only creates/promotes the administrator.
CMD ["sh", "-c", "npx prisma migrate deploy && node prisma/seed.js && node src/server.js"]
