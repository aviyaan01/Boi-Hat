import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import * as cookieParser from 'cookie-parser';
import * as express from 'express';
import * as path from 'path';
import { AppModule } from '../../app.module';
import { ResponseInterceptor } from '../../common/response.interceptor';
import { HttpExceptionFilter } from '../../common/http-exception.filter';
import { PrismaService } from '../../common/prisma.service';
import { BooksRepository } from './books.repository';
import { EmailService } from '../email/email.service';
import { createTestPrismaService } from '../../test/test-db.helper';
import { v4 as uuidv4 } from 'uuid';
import { BookCondition, BookStatus, FeaturedPackage } from '@boi-hat/shared-types';

const TEST_ACCESS_SECRET = 'test_access_secret_minimum_32_characters_long_2026';
const TEST_REFRESH_SECRET = 'test_refresh_secret_minimum_32_characters_long_2026';

// Minimal valid 1x1 PNG magic bytes
const VALID_PNG_BUFFER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

describe('Access-Control Hardening (Issues 1-5)', () => {
  let app: INestApplication;
  let testPrisma: PrismaService;
  let booksRepo: BooksRepository;
  let buyerToken: string;
  let sellerToken: string;
  let otherSellerToken: string;
  let adminToken: string;
  let sellerId: string;
  let otherSellerId: string;
  let testCategoryId: string;
  const createdUserIds: string[] = [];
  const createdBookIds: string[] = [];

  const originalEnv = { ...process.env };

  beforeAll(async () => {
    process.env.NODE_ENV = 'development';
    process.env.ALLOW_DEV_CODE = 'true';
    process.env.STORAGE_PROVIDER = 'local';
    process.env.JWT_ACCESS_SECRET = TEST_ACCESS_SECRET;
    process.env.JWT_REFRESH_SECRET = TEST_REFRESH_SECRET;

    testPrisma = await createTestPrismaService();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(testPrisma)
      .compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    app.use('/uploads', express.static(path.resolve(process.cwd(), 'uploads')));
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    app.useGlobalInterceptors(new ResponseInterceptor());
    app.useGlobalFilters(new HttpExceptionFilter());

    await app.init();

    booksRepo = app.get(BooksRepository);
    await testPrisma.authRateLimit.deleteMany({ where: { key: { startsWith: 'rl:ip:' } } }).catch(() => {});
    const emailService = app.get(EmailService);
    jest.spyOn(emailService, 'sendVerificationCode').mockResolvedValue(true);

    const suffix = uuidv4().slice(0, 8);
    const makeUser = async (role: 'buyer' | 'seller' | 'admin') => {
      const email = `ac_${role}_${suffix}_${Math.floor(Math.random() * 10000)}@example.com`;
      const u = await testPrisma.user.create({
        data: {
          name: `AC ${role}`,
          username: `ac_${role}_${suffix}_${Math.floor(Math.random() * 10000)}`,
          email,
          role,
          city: 'Dhaka',
          email_verified_at: new Date(),
        },
      });
      createdUserIds.push(u.id);
      return u;
    };

    const buyerUser = await makeUser('buyer');
    const sellerUser = await makeUser('seller');
    const otherSellerUser = await makeUser('seller');
    const adminUser = await makeUser('admin');

    const cat = await testPrisma.category.create({
      data: {
        name_en: `AC Literature ${suffix}`,
        name_bn: 'সাহিত্য',
        slug: `ac-lit-${suffix}`,
      },
    });
    testCategoryId = cat.id;

    // Seed an active book in Postgres + in-memory for seller so Issue 2 & Issue 4 find it
    const seededBook = await testPrisma.book.create({
      data: {
        seller_id: sellerUser.id,
        title_en: `AC Seeded Book ${suffix}`,
        title_bn: `বই ${suffix}`,
        description: 'Seeded book for access control tests',
        condition: BookCondition.GOOD as any,
        price: 250,
        status: BookStatus.ACTIVE as any,
      },
    });
    createdBookIds.push(seededBook.id);

    const login = async (email: string) => {
      const reqRes = await request(app.getHttpServer())
        .post('/auth/login/request-code')
        .send({ identifier: email })
        .expect(200);
      const verifyRes = await request(app.getHttpServer())
        .post('/auth/login/verify-code')
        .send({ identifier: email, code: reqRes.body.data.dev_code })
        .expect(200);
      return {
        token: verifyRes.body.data.accessToken as string,
        userId: verifyRes.body.data.user.id as string,
      };
    };

    const buyer = await login(buyerUser.email!);
    const seller = await login(sellerUser.email!);
    const otherSeller = await login(otherSellerUser.email!);
    const admin = await login(adminUser.email!);

    buyerToken = buyer.token;
    sellerToken = seller.token;
    otherSellerToken = otherSeller.token;
    adminToken = admin.token;
    sellerId = seller.userId;
    otherSellerId = otherSeller.userId;
  }, 60000);

  afterAll(async () => {
    if (createdBookIds.length > 0) {
      await testPrisma.book.deleteMany({ where: { id: { in: createdBookIds } } });
    }
    if (testCategoryId) {
      await testPrisma.category.deleteMany({ where: { id: testCategoryId } });
    }
    if (createdUserIds.length > 0) {
      await testPrisma.book.deleteMany({ where: { seller_id: { in: createdUserIds } } });
      await testPrisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await app.close();
    await testPrisma.$disconnect();
    process.env = originalEnv;
  }, 30000);

  // ==========================================================================
  // Issue 1: merchants/* requires JWT auth + role guard & uses authenticated user
  // ==========================================================================
  describe('Issue 1: merchants/* auth, role guard, and authenticated userId', () => {
    it('rejects unauthenticated (401) and buyer (403) requests to merchant management routes', async () => {
      await request(app.getHttpServer()).get('/merchants/my-store').expect(401);
      await request(app.getHttpServer()).patch('/merchants/my-store').send({ name: 'Hack' }).expect(401);
      await request(app.getHttpServer())
        .post('/merchants/inventory/bulk-import')
        .send({ items: [] })
        .expect(401);

      // Buyer lacks seller/merchant/admin role -> 403
      await request(app.getHttpServer())
        .get('/merchants/my-store')
        .set('Authorization', `Bearer ${buyerToken}`)
        .expect(403);
    });

    it('uses the authenticated seller userId instead of hardcoded user-uuid-seller-1', async () => {
      const res = await request(app.getHttpServer())
        .post('/merchants/inventory/bulk-import')
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({
          items: [
            {
              title_bn: 'অথেন্টিকেটেড মার্চেন্ট বই',
              title_en: 'Authenticated Merchant Book',
              condition: BookCondition.GOOD,
              price: 200,
              stock_count: 2,
            },
          ],
        })
        .expect(201);

      const importedId = res.body.data.book_ids[0];
      const book = await booksRepo.getBookById(importedId);
      expect(book?.seller_id).toBe(sellerId);
      expect(book?.seller_id).not.toBe('user-uuid-seller-1');
    });
  });

  // ==========================================================================
  // Issue 2: conversations GET/POST /:id/messages verifies participant
  // ==========================================================================
  describe('Issue 2: Conversation message participant access control', () => {
    it('blocks non-participants from reading or posting to a conversation (403)', async () => {
      const sellerBookId = createdBookIds[0];

      // Buyer starts conversation with seller
      const convRes = await request(app.getHttpServer())
        .post('/conversations')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ book_id: sellerBookId, initial_message: 'Private message' })
        .expect(201);
      const convId = convRes.body.data.id;

      // Participant (buyer) can read and send
      await request(app.getHttpServer())
        .get(`/conversations/${convId}/messages`)
        .set('Authorization', `Bearer ${buyerToken}`)
        .expect(200);

      // Unrelated third user (otherSeller) CANNOT read or post -> 403
      await request(app.getHttpServer())
        .get(`/conversations/${convId}/messages`)
        .set('Authorization', `Bearer ${otherSellerToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .post(`/conversations/${convId}/messages`)
        .set('Authorization', `Bearer ${otherSellerToken}`)
        .send({ text: 'Intruder message' })
        .expect(403);
    });
  });

  // ==========================================================================
  // Issue 3: books PATCH DTO whitelist, ownership, and createBook -> PENDING_REVIEW
  // ==========================================================================
  describe('Issue 3: Books PATCH whitelist, ownership, and PENDING_REVIEW on create', () => {
    it('creates new books with status PENDING_REVIEW requiring admin approval, and rejects forbidden fields on PATCH', async () => {
      const createRes = await request(app.getHttpServer())
        .post('/books')
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({
          title_bn: 'নতুন বই পেন্ডিং',
          title_en: 'New Pending Book',
          category_ids: [testCategoryId],
          description: 'Fresh copy',
          condition: BookCondition.LIKE_NEW,
          price: 300,
          images: [
            'https://example.com/1.jpg',
            'https://example.com/2.jpg',
            'https://example.com/3.jpg',
          ],
        })
        .expect(201);

      const bookId = createRes.body.data.id;
      expect(createRes.body.data.status).toBe(BookStatus.PENDING_REVIEW);

      // Non-owner cannot PATCH -> 403
      await request(app.getHttpServer())
        .patch(`/books/${bookId}`)
        .set('Authorization', `Bearer ${otherSellerToken}`)
        .send({ price: 100 })
        .expect(403);

      // Owner cannot edit status, seller_id, or is_featured -> 400
      await request(app.getHttpServer())
        .patch(`/books/${bookId}`)
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({ status: BookStatus.ACTIVE })
        .expect(400);

      await request(app.getHttpServer())
        .patch(`/books/${bookId}`)
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({ seller_id: otherSellerId })
        .expect(400);

      await request(app.getHttpServer())
        .patch(`/books/${bookId}`)
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({ is_featured: true })
        .expect(400);

      // Owner CAN edit whitelisted fields (price, description)
      const patchRes = await request(app.getHttpServer())
        .patch(`/books/${bookId}`)
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({ price: 280, description: 'Updated description' })
        .expect(200);
      expect(patchRes.body.data.price).toBe(280);
      expect(patchRes.body.data.status).toBe(BookStatus.PENDING_REVIEW);

      // Admin approval transitions it to ACTIVE
      const approveRes = await request(app.getHttpServer())
        .patch(`/admin/books/${bookId}/approve`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(approveRes.body.data.status).toBe(BookStatus.ACTIVE);
    });
  });

  // ==========================================================================
  // Issue 4: POST /books/:id/feature always requires payment; /admin/ads/expire-check admin-only
  // ==========================================================================
  describe('Issue 4: Featured ads always require payment & admin-only expire-check', () => {
    it('ignores pay_now:false and always requires payment on POST /books/:id/feature', async () => {
      const sellerBookId = createdBookIds[0];

      const res = await request(app.getHttpServer())
        .post(`/books/${sellerBookId}/feature`)
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({ package_type: FeaturedPackage.URGENT_3D, pay_now: false })
        .expect(201);

      expect(res.body.data.requires_payment).toBe(true);
      expect(res.body.data.transaction_id).toBeTruthy();

      // Book must NOT be featured before payment is verified
      const afterBook = await booksRepo.getBookById(sellerBookId);
      expect(afterBook?.is_featured).toBe(false);
    });

    it('protects POST /admin/ads/expire-check with admin auth (401/403/201)', async () => {
      await request(app.getHttpServer()).post('/admin/ads/expire-check').expect(401);

      await request(app.getHttpServer())
        .post('/admin/ads/expire-check')
        .set('Authorization', `Bearer ${buyerToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .post('/admin/ads/expire-check')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(201);
    });
  });

  // ==========================================================================
  // Issue 5: /uploads/image auth, magic bytes, fixed folder whitelist, static serve
  // ==========================================================================
  describe('Issue 5: /uploads/image auth, magic bytes, folder whitelist & static serving', () => {
    it('requires authentication on POST /uploads/image (401)', async () => {
      await request(app.getHttpServer())
        .post('/uploads/image')
        .attach('file', VALID_PNG_BUFFER, { filename: 'test.png', contentType: 'image/png' })
        .expect(401);
    });

    it('rejects spoofed non-image files (e.g. HTML/script disguised as image/png) by magic bytes', async () => {
      const fakePng = Buffer.from('<html><script>alert(1)</script></html>', 'utf8');
      await request(app.getHttpServer())
        .post('/uploads/image')
        .set('Authorization', `Bearer ${sellerToken}`)
        .attach('file', fakePng, { filename: 'evil.png', contentType: 'image/png' })
        .expect(400);
    });

    it('accepts valid PNG, ignores client folder traversal, and serves file via /uploads static route', async () => {
      const res = await request(app.getHttpServer())
        .post('/uploads/image?folder=../../etc/passwd')
        .set('Authorization', `Bearer ${sellerToken}`)
        .attach('file', VALID_PNG_BUFFER, { filename: 'cover.png', contentType: 'image/png' })
        .expect(201);

      const url = res.body.data.url as string;
      expect(url).toMatch(/^\/uploads\/boihat_books\/.+\.png$/);
      expect(url).not.toContain('etc');

      // Static route serves the uploaded file in dev
      await request(app.getHttpServer()).get(url).expect(200);
    });
  });
});
