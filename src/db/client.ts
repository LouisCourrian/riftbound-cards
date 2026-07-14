/**
 * Singleton `PrismaClient` used across the seed / query code.
 *
 * Prisma reads the SQLite URL from the DATABASE_URL env var. `.env.example`
 * ships a sensible default (`file:../data/riftbound.db` — Prisma resolves
 * relative paths against `prisma/schema.prisma`).
 */

import { PrismaClient } from '@prisma/client';

let cached: PrismaClient | undefined;

export function getPrisma(): PrismaClient {
  if (!cached) {
    cached = new PrismaClient({
      log: process.env.PRISMA_LOG ? ['query', 'warn', 'error'] : ['warn', 'error'],
    });
  }
  return cached;
}
