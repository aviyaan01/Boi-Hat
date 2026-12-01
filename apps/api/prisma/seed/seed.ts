import { PrismaClient } from '@prisma/client';
import { CATEGORIES_SEED, AUTHORS_SEED, PUBLISHERS_SEED, SHOPS_SEED } from './seedData';
import { generate160Books } from './seedBooks';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  if (process.env.NODE_ENV === 'production') {
    console.error('❌ FATAL: Database seeding is strictly prohibited in production (NODE_ENV=production).');
    process.exit(1);
  }

  console.log('🌱 Starting Boi-Hat Database Seeding (development only)...');

  try {
    await prisma.$connect();
  } catch (err: any) {
    console.error(`❌ PostgreSQL is not reachable on configured DATABASE_URL: ${err?.message || err}`);
    process.exit(1);
  }

  // 1. Seed Users (admin is only created from ADMIN_EMAIL env var, with no hardcoded phone or OTP)
  if (process.env.ADMIN_EMAIL && process.env.ADMIN_EMAIL.trim()) {
    const adminEmail = process.env.ADMIN_EMAIL.trim().toLowerCase();
    await prisma.user.upsert({
      where: { email: adminEmail },
      update: { role: 'admin' },
      create: {
        name: process.env.ADMIN_NAME || 'Boi-Hat Admin',
        email: adminEmail,
        username: (process.env.ADMIN_USERNAME || 'boihat_admin').trim().toLowerCase(),
        role: 'admin',
        city: 'Dhaka',
        area: 'Shahbagh',
        email_verified_at: new Date(),
      },
    });
  }

  const seller1 = await prisma.user.upsert({
    where: { email: 'tanvir@example.com' },
    update: {},
    create: {
      name: 'Tanvir Ahmed (তানভীর আহমেদ)',
      username: 'tanvir_seller',
      email: 'tanvir@example.com',
      role: 'seller',
      city: 'Dhaka',
      area: 'Nilkhet',
      email_verified_at: new Date(),
    },
  });

  const seller2 = await prisma.user.upsert({
    where: { email: 'farhana@example.com' },
    update: {},
    create: {
      name: 'Farhana Rahman (ফারহানা রহমান)',
      username: 'farhana_seller',
      email: 'farhana@example.com',
      role: 'seller',
      city: 'Dhaka',
      area: 'Dhanmondi',
      email_verified_at: new Date(),
    },
  });

  const seller3 = await prisma.user.upsert({
    where: { email: 'kamrul@example.com' },
    update: {},
    create: {
      name: 'Kamrul Hasan (কামরুল হাসান)',
      username: 'kamrul_seller',
      email: 'kamrul@example.com',
      role: 'seller',
      city: 'Dhaka',
      area: 'Bangla Bazar',
      email_verified_at: new Date(),
    },
  });

  await prisma.user.upsert({
    where: { email: 'sabbir@example.com' },
    update: {},
    create: {
      name: 'Sabbir Hossain (সাব্বির হোসেন)',
      username: 'sabbir_buyer',
      email: 'sabbir@example.com',
      role: 'buyer',
      city: 'Dhaka',
      area: 'Uttara',
      email_verified_at: new Date(),
    },
  });

  console.log('✅ Users seeded');

  // 2. Seed Shops (each shop owned by a distinct seller)
  const shopSellers = [seller1, seller2, seller3];
  for (let i = 0; i < SHOPS_SEED.length; i++) {
    const s = SHOPS_SEED[i];
    const seller = shopSellers[i] || seller1;
    await prisma.shop.upsert({
      where: { slug: s.slug },
      update: {},
      create: {
        user_id: seller.id,
        name: s.name,
        slug: s.slug,
        address: s.address,
        contact_phone: s.contact_phone,
        is_verified: s.is_verified,
        subscription_plan: s.subscription_plan,
        logo_url: s.logo_url,
      },
    });
  }
  console.log('✅ Shops seeded');

  // 3. Seed Categories
  const categoryMap = new Map<string, string>();
  for (const c of CATEGORIES_SEED) {
    const parentId = c.parent_slug ? categoryMap.get(c.parent_slug) : null;
    const cat = await prisma.category.upsert({
      where: { slug: c.slug },
      update: {},
      create: {
        name_en: c.name_en,
        name_bn: c.name_bn,
        level: c.level,
        icon_url: c.icon_url,
        slug: c.slug,
        parent_id: parentId,
      },
    });
    categoryMap.set(c.slug, cat.id);
  }
  console.log('✅ Categories seeded');

  // 4. Seed Authors
  const authorRecords: any[] = [];
  for (const a of AUTHORS_SEED) {
    let rec = await prisma.author.findFirst({ where: { name_en: a.name_en } });
    if (!rec) {
      rec = await prisma.author.create({
        data: {
          name_en: a.name_en,
          name_bn: a.name_bn,
          aliases: a.aliases,
        },
      });
    }
    authorRecords.push(rec);
  }
  console.log('✅ Authors seeded');

  // 5. Seed Publishers
  const publisherRecords: any[] = [];
  for (const p of PUBLISHERS_SEED) {
    let pub = await prisma.publisher.findFirst({ where: { name_en: p.name_en } });
    if (!pub) {
      pub = await prisma.publisher.create({
        data: {
          name_en: p.name_en,
          name_bn: p.name_bn,
        },
      });
    }
    publisherRecords.push(pub);
  }
  console.log('✅ Publishers seeded');

  // 6. Seed Books
  const existingBookCount = await prisma.book.count();
  if (existingBookCount === 0) {
    const books = generate160Books();
    for (let i = 0; i < books.length; i++) {
      const b = books[i];
      const author = authorRecords[b.author_index] || authorRecords[0];
      const publisher = publisherRecords[b.publisher_index] || publisherRecords[0];
      const seller = i % 2 === 0 ? seller1 : seller2;

      const book = await prisma.book.create({
        data: {
          seller_id: seller.id,
          title_en: b.title_en,
          title_bn: b.title_bn,
          author_id: author.id,
          publisher_id: publisher.id,
          description: b.description,
          condition: b.condition,
          language: b.language,
          price: b.price,
          original_price: b.original_price,
          edition: b.edition,
          publication_year: b.publication_year,
          is_rare: b.is_rare || false,
          is_featured: b.is_featured || false,
          stock_count: b.stock_count,
          weight_bucket: b.weight_bucket,
          images: {
            create: b.images.map((url, imgIdx) => ({
              url,
              sort_order: imgIdx,
              is_primary: imgIdx === 0,
            })),
          },
        },
      });

      for (const cSlug of b.category_slugs) {
        const catId = categoryMap.get(cSlug);
        if (catId) {
          await prisma.bookCategory.create({
            data: {
              book_id: book.id,
              category_id: catId,
            },
          });
        }
      }
    }
    console.log(`✅ ${books.length} Books seeded successfully!`);
  } else {
    console.log(`ℹ️ Books already seeded (${existingBookCount} books exist).`);
  }
}

main()
  .catch((e) => {
    console.error('Seed script note:', e.message);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

