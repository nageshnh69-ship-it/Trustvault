'use strict';

const { PrismaClient } = require('@prisma/client');

const globalForPrisma = globalThis;

const prisma =
  globalForPrisma.__trustvaultPrisma ||
  new PrismaClient({
    log:
      process.env.NODE_ENV === 'test'
        ? []
        : process.env.PRISMA_LOG === 'query'
          ? ['query', 'warn', 'error']
          : ['warn', 'error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.__trustvaultPrisma = prisma;
}

module.exports = prisma;
