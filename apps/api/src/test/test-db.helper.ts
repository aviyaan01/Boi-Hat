import * as dotenv from 'dotenv';
import * as path from 'path';
import { PrismaService } from '../common/prisma.service';

dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

export function getTestDatabaseUrl(): string {
  if (process.env.TEST_DATABASE_URL) {
    return process.env.TEST_DATABASE_URL;
  }
  const baseUrl = process.env.DATABASE_URL || process.env.DIRECT_URL;
  if (!baseUrl) {
    throw new Error('DATABASE_URL or TEST_DATABASE_URL is required to run Postgres integration tests.');
  }
  const url = new URL(baseUrl);
  url.searchParams.set('schema', 'test_boihat');
  return url.toString();
}

export async function createTestPrismaService(): Promise<PrismaService> {
  const testUrl = getTestDatabaseUrl();
  process.env.DATABASE_URL = testUrl;
  const prisma = new PrismaService();

  let lastErr: any;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await prisma.$connect();
      prisma.isConnected = true;
      return prisma;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, attempt * 1000));
    }
  }
  throw lastErr;
}
