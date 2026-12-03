import { PrismaClient, Role } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import * as dotenv from 'dotenv';
import * as path from 'path';

// Load .env
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const prisma = new PrismaClient();
const BCRYPT_COST = 12;

async function main() {
  const isProduction = process.env.NODE_ENV === 'production';
  const rawUsername = (process.env.ADMIN_USERNAME || '').trim().toLowerCase();
  const rawPassword = process.env.ADMIN_PASSWORD || '';

  if (!rawUsername || !rawPassword) {
    const msg =
      'ADMIN_USERNAME and ADMIN_PASSWORD environment variables are strictly required to seed an administrator account.';
    if (isProduction) {
      throw new Error(`FATAL (production): ${msg}`);
    }
    throw new Error(msg);
  }

  if (!/^[a-z0-9_]{3,20}$/.test(rawUsername)) {
    throw new Error(
      'ADMIN_USERNAME must be 3-20 characters containing only lowercase letters, digits, and underscore.',
    );
  }

  if (rawPassword.length < 8) {
    throw new Error('ADMIN_PASSWORD must be at least 8 characters long.');
  }

  const name = (process.env.ADMIN_NAME || 'Boi-Hat Administrator').trim();
  const passwordHash = await bcrypt.hash(rawPassword, BCRYPT_COST);

  console.log('Seeding / updating Administrator account...');
  console.log(`- Username: ${rawUsername}`);

  const admin = await prisma.user.upsert({
    where: { username: rawUsername },
    update: {
      role: Role.admin,
      status: 'active',
      name,
      password_hash: passwordHash,
      failed_login_attempts: 0,
      locked_until: null,
    },
    create: {
      username: rawUsername,
      name,
      password_hash: passwordHash,
      role: Role.admin,
      status: 'active',
      city: 'Dhaka',
      rating_avg: 5.0,
      rating_count: 1,
    },
  });

  console.log(`✓ Admin user successfully provisioned with ID: ${admin.id}`);
}

main()
  .catch((e) => {
    console.error('Failed to seed admin user:', e.message || e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
