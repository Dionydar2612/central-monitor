// Used only inside the Docker image at container startup. Avoids ts-node
// entirely: the raw generated/prisma/client the prisma generator writes is
// TypeScript source (compiled into dist/generated/... by our own tsc build,
// via a slightly unusual path — see docker-entrypoint.sh's main.js comment),
// so requiring the already-compiled copy here is both simpler and more
// reliable than trying to run prisma/seed.ts through ts-node at runtime.
const bcrypt = require('bcryptjs');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const { PrismaClient } = require('../dist/generated/prisma/client');

const adapter = new PrismaBetterSqlite3({ url: process.env.DATABASE_URL ?? 'file:./dev.db' });
const prisma = new PrismaClient({ adapter });

async function main() {
  const passwordHash = await bcrypt.hash('ChangeMe123!', 12);

  await prisma.user.upsert({
    where: { email: 'admin@intellex.local' },
    update: {},
    create: {
      email: 'admin@intellex.local',
      displayName: 'Local Admin',
      role: 'ADMIN',
      authProvider: 'LOCAL',
      passwordHash,
    },
  });

  console.log('Seeded local admin: admin@intellex.local / ChangeMe123!');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
