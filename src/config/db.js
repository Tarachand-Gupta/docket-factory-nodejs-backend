const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

const connectDB = async () => {
  try {
    await prisma.$connect();
    console.log(`✅ Postgres connected via Prisma`);
  } catch (err) {
    console.error('❌ Postgres connection failed:', err.message);
    process.exit(1);
  }
};

module.exports = { prisma, connectDB };
