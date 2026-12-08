# --- build stage -----------------------------------------------------------
FROM node:20-bookworm-slim AS builder
WORKDIR /app

# build tools for native deps (better-sqlite3) in case no prebuilt binary
# matches this exact node/glibc combination
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 make g++ ca-certificates \
    && rm -rf /var/lib/apt/lists/*

RUN corepack enable && corepack prepare pnpm@10 --activate

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .
RUN npx prisma generate
RUN pnpm run build
# ทดสอบ User Analytics (parse / สรุป / retention / สิทธิ์) กับ SQLite จริง · ไม่ผ่าน = build ไม่ผ่าน
# better-sqlite3 เป็น native module: บางครั้ง pnpm install ไม่ได้ build ไฟล์ .node ให้ -> build ให้แน่ใจก่อนทดสอบ
RUN pnpm rebuild better-sqlite3 && node --test test/analytics.test.js
RUN pnpm prune --prod

# --- หน้าเว็บ (React/Vite) -> /app/public ให้ backend เสิร์ฟเองที่พอร์ตเดียวกัน (ไม่ต้องมี nginx แยก) ---
FROM node:20-bookworm-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
ENV VITE_API_BASE_URL=/api
RUN npm run build

# --- runtime stage -----------------------------------------------------------
FROM node:20-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/generated ./generated
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/prisma.config.ts ./prisma.config.ts
COPY --from=builder /app/package.json ./package.json
COPY --from=web /web/dist ./public
COPY docker-entrypoint.sh ./
RUN chmod +x docker-entrypoint.sh

EXPOSE 3000
ENTRYPOINT ["./docker-entrypoint.sh"]
