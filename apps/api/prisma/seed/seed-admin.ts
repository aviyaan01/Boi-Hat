import { PrismaClient, Role } from '@prisma/client';
import * as dotenv from 'dotenv';
import * as path from 'path';

// Load .env
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const prisma = new PrismaClient();

async function main() {
  const rawEmail = process.env.ADMIN_EMAIL;
  if (!rawEmail || !rawEmail.trim()) {
    throw new Error('ADMIN_EMAIL environment variable is required to seed an administrator account.');
  }

  const email = rawEmail.trim().toLowerCase();
  const username = (process.env.ADMIN_USERNAME || 'boihat_admin').trim().toLowerCase();
  const name = process.env.ADMIN_NAME || 'Boi-Hat System Administrator';

  console.log('Seeding / verifying production Administrator account...');
  console.log(`- Username: ${username}`);
  console.log(`- Email:    ${email}`);

  const admin = await prisma.user.upsert({
    where: { email },
    update: {
      role: Role.admin,
      status: 'active',
      name,
      username,
      email_verified_at: new Date(),
    },
    create: {
      email,
      username,
      name,
      role: Role.admin,
      status: 'active',
      email_verified_at: new Date(),
      city: 'Dhaka',
      rating_avg: 5.0,
      rating_count: 1,
    },
  });

  console.log(`✓ Admin user successfully provisioned with ID: ${admin.id}`);
}

main()
  .catch((e) => {
    console.error('Failed to seed admin user:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
