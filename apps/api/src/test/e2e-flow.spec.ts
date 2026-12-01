import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { AppModule } from '../app.module';
import { ResponseInterceptor } from '../common/response.interceptor';
import { HttpExceptionFilter } from '../common/http-exception.filter';
import { PrismaService } from '../common/prisma.service';
import { createTestPrismaService } from './test-db.helper';
import { v4 as uuidv4 } from 'uuid';
import * as cookieParser from 'cookie-parser';
import { BookCondition, WeightBucket, OrderStatus, PaymentMethod } from '@boi-hat/shared-types';

describe('Boi-Hat End-to-End User Flow (Section 17 & 20)', () => {
  let app: INestApplication;
  let testPrisma: PrismaService;
  let sellerToken: string;
  let buyerToken: string;
  let adminToken: string;
  let sellerEmail: string;
  let buyerEmail: string;
  let adminEmail: string;
  let testCategoryId: string;
  let createdBookId: string;
  let conversationId: string;
  let orderId: string;
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    process.env.NODE_ENV = 'development';
    process.env.ALLOW_DEV_CODE = 'true';
    process.env.JWT_ACCESS_SECRET =
      process.env.JWT_ACCESS_SECRET || 'test_access_secret_minimum_32_characters_2026';
    process.env.JWT_REFRESH_SECRET =
      process.env.JWT_REFRESH_SECRET || 'test_refresh_secret_minimum_32_characters_2026';

    testPrisma = await createTestPrismaService();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(testPrisma)
      .compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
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
    await testPrisma.authRateLimit.deleteMany({ where: { key: { startsWith: 'rl:ip:' } } }).catch(() => {});

    const suffix = uuidv4().slice(0, 8);
    const makeUser = async (role: 'buyer' | 'seller' | 'admin') => {
      const email = `e2e_${role}_${suffix}@example.com`;
      const u = await testPrisma.user.create({
        data: {
          name: `E2E ${role}`,
          username: `e2e_${role}_${suffix}`,
          email,
          role,
          city: 'Dhaka',
          email_verified_at: new Date(),
        },
      });
      createdUserIds.push(u.id);
      return u;
    };

    const s = await makeUser('seller');
    const b = await makeUser('buyer');
    const a = await makeUser('admin');
    sellerEmail = s.email!;
    buyerEmail = b.email!;
    adminEmail = a.email!;

    const cat = await testPrisma.category.create({
      data: {
        name_en: `E2E Literature ${suffix}`,
        name_bn: 'সাহিত্য',
        slug: `e2e-lit-${suffix}`,
      },
    });
    testCategoryId = cat.id;
  }, 60000);

  afterAll(async () => {
    if (orderId) {
      await testPrisma.review.deleteMany({ where: { order_id: orderId } });
      await testPrisma.order.deleteMany({ where: { id: orderId } });
    }
    if (createdBookId) {
      await testPrisma.book.deleteMany({ where: { id: createdBookId } });
    }
    if (testCategoryId) {
      await testPrisma.category.deleteMany({ where: { id: testCategoryId } });
    }
    if (createdUserIds.length > 0) {
      await testPrisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    if (app) await app.close();
    if (testPrisma) await testPrisma.$disconnect();
  }, 30000);

  // Step 1: Login via Email Verification (Seller)
  it('Step 1: Seller requests login code and logs in', async () => {
    // Request login verification code
    const codeRes = await request(app.getHttpServer())
      .post('/auth/login/request-code')
      .send({ identifier: sellerEmail })
      .expect(200);

    expect(codeRes.body.success).toBe(true);
    const devCode = codeRes.body.data.dev_code;
    expect(devCode).toBeTruthy();

    // Verify login code
    const verifyRes = await request(app.getHttpServer())
      .post('/auth/login/verify-code')
      .send({ identifier: sellerEmail, code: devCode })
      .expect(200);

    expect(verifyRes.body.success).toBe(true);
    sellerToken = verifyRes.body.data.accessToken;
    expect(sellerToken).toBeTruthy();
  });

  // Step 2: Login via Email Verification (Buyer)
  it('Step 2: Buyer requests login code and logs in', async () => {
    const codeRes = await request(app.getHttpServer())
      .post('/auth/login/request-code')
      .send({ identifier: buyerEmail })
      .expect(200);

    const devCode = codeRes.body.data.dev_code;
    expect(devCode).toBeTruthy();

    const verifyRes = await request(app.getHttpServer())
      .post('/auth/login/verify-code')
      .send({ identifier: buyerEmail, code: devCode })
      .expect(200);

    expect(verifyRes.body.success).toBe(true);
    buyerToken = verifyRes.body.data.accessToken;
    expect(buyerToken).toBeTruthy();
  });

  // Step 3: Seller lists a book (minimum 3 photos enforced per Section 5.1 & 15)
  it('Step 3: Seller lists a book with 3+ photos and category hierarchy', async () => {
    // Attempt with fewer than 3 photos should fail validation
    await request(app.getHttpServer())
      .post('/books')
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({
        title_bn: 'টেস্ট বই',
        title_en: 'Test Book',
        category_ids: ['cat-uuid-academic'],
        description: 'অল্প পড়া ফ্রেশ কভার',
        condition: BookCondition.LIKE_NEW,
        price: 250,
        images: ['https://example.com/cover.jpg'], // only 1 image
      })
      .expect(400);

    // Create with 3 valid photos
    const createRes = await request(app.getHttpServer())
      .post('/books')
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({
        title_bn: 'হিমুর মধ্যদুপুর (বিশেষ সংস্করণ)',
        title_en: 'Himur Moddhodupur (Special Edition)',
        category_ids: [testCategoryId],
        description: 'হুমায়ূন আহমেদের জনপ্রিয় উপন্যাস। অক্ষত কভার ও নিখুঁত পাতা।',
        condition: BookCondition.LIKE_NEW,
        price: 220,
        original_price: 350,
        weight_bucket: WeightBucket.UNDER_300G,
        images: [
          'https://images.unsplash.com/photo-1544947950-fa07a98d237f?w=600&q=80',
          'https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?w=600&q=80',
          'https://images.unsplash.com/photo-1510172951991-856a654063f9?w=600&q=80',
        ],
      })
      .expect(201);

    expect(createRes.body.success).toBe(true);
    createdBookId = createRes.body.data.id;
    expect(createdBookId).toBeTruthy();
    expect(createRes.body.data.price).toBe(220);
    expect(createRes.body.data.images).toHaveLength(3);

    // Admin approves the newly created PENDING_REVIEW listing
    const adminReq = await request(app.getHttpServer())
      .post('/auth/login/request-code')
      .send({ identifier: adminEmail })
      .expect(200);
    const adminVerify = await request(app.getHttpServer())
      .post('/auth/login/verify-code')
      .send({ identifier: adminEmail, code: adminReq.body.data.dev_code })
      .expect(200);
    adminToken = adminVerify.body.data.accessToken;
    await request(app.getHttpServer())
      .patch(`/admin/books/${createdBookId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });

  // Step 4: Buyer searches for the book (Banglish / Bengali query)
  it('Step 4: Buyer searches and finds the newly listed book', async () => {
    const searchRes = await request(app.getHttpServer())
      .get('/books?q=হিমুর')
      .expect(200);

    expect(searchRes.body.success).toBe(true);
    expect(searchRes.body.data.length).toBeGreaterThan(0);
    const found = searchRes.body.data.find((b: any) => b.id === createdBookId);
    expect(found).toBeTruthy();
  });

  // Step 5: Buyer starts a conversation and messages the seller
  it('Step 5: Buyer messages the seller regarding the book', async () => {
    const convRes = await request(app.getHttpServer())
      .post('/conversations')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({
        book_id: createdBookId,
        initial_message: 'আসসালামু আলাইকুম, বইটি কি এখনও এভেইলেবল আছে?',
      })
      .expect(201);

    expect(convRes.body.success).toBe(true);
    conversationId = convRes.body.data.id;
    expect(conversationId).toBeTruthy();

    // Seller replies
    const replyRes = await request(app.getHttpServer())
      .post(`/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({ text: 'জ্বি ভাইয়া, বইটি সম্পূর্ণ প্রস্তুত আছে।' })
      .expect(201);

    expect(replyRes.body.success).toBe(true);
  });

  // Step 6: Buyer places a Cash on Delivery (COD) order
  it('Step 6: Buyer places Cash on Delivery (COD) order', async () => {
    const orderRes = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({
        book_id: createdBookId,
        delivery_address: 'House 12, Road 4, Sector 7, Uttara, Dhaka-1230',
        payment_method: PaymentMethod.COD,
      })
      .expect(201);

    expect(orderRes.body.success).toBe(true);
    orderId = orderRes.body.data.id;
    expect(orderRes.body.data.price).toBe(220);
    expect(orderRes.body.data.delivery_fee).toBe(60); // ৳60 Dhaka delivery
    expect(orderRes.body.data.total_amount).toBe(280); // 220 + 60
    expect(orderRes.body.data.order_status).toBe(OrderStatus.PENDING);
  });

  // Step 7: Seller confirms order and ships with courier tracking ID
  it('Step 7: Seller confirms and ships order with courier tracking ID', async () => {
    // Confirm order
    const confirmRes = await request(app.getHttpServer())
      .patch(`/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({ status: OrderStatus.CONFIRMED })
      .expect(200);

    expect(confirmRes.body.data.order_status).toBe(OrderStatus.CONFIRMED);

    // Ship with tracking ID
    const shipRes = await request(app.getHttpServer())
      .patch(`/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({
        status: OrderStatus.SHIPPED,
        courier_tracking_id: 'PATHAO-DHK-48201',
      })
      .expect(200);

    expect(shipRes.body.data.order_status).toBe(OrderStatus.SHIPPED);
    expect(shipRes.body.data.courier_tracking_id).toBe('PATHAO-DHK-48201');
  });

  // Step 8: Order delivered by admin/verified courier and 48-hour buyer protection activates
  it('Step 8: Verified delivery marks order DELIVERED, triggering 48-hour dispute protection window', async () => {
    const deliverRes = await request(app.getHttpServer())
      .patch(`/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: OrderStatus.DELIVERED })
      .expect(200);

    expect(deliverRes.body.data.order_status).toBe(OrderStatus.DELIVERED);
    expect(deliverRes.body.data.delivered_at).toBeTruthy();
    expect(deliverRes.body.data.dispute_window_expires_at).toBeTruthy();

    // Buyer confirms receipt after delivery
    const receiptRes = await request(app.getHttpServer())
      .post(`/orders/${orderId}/confirm-receipt`)
      .set('Authorization', `Bearer ${buyerToken}`)
      .expect(200);
    expect(receiptRes.body.data.buyer_confirmed_at).toBeTruthy();
  });

  // Step 9: Buyer leaves a 5-star review on delivered order (Phase 3)
  it('Step 9: Buyer submits 5-star review for delivered order', async () => {
    const reviewRes = await request(app.getHttpServer())
      .post(`/orders/${orderId}/review`)
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({
        rating: 5,
        comment: 'অসাধারণ সার্ভিস! বইটি খুব যত্ন সহকারে পৌঁছেছে।',
      })
      .expect(201);

    expect(reviewRes.body.success).toBe(true);
    expect(reviewRes.body.data.rating).toBe(5);
    expect(reviewRes.body.data.comment).toContain('অসাধারণ');
  });

  // Step 10: Seller checks wallet and verifies pending balance credit (Phase 3)
  it('Step 10: Seller views wallet and sees pending escrow balance', async () => {
    const walletRes = await request(app.getHttpServer())
      .get('/wallet')
      .set('Authorization', `Bearer ${sellerToken}`)
      .expect(200);

    expect(walletRes.body.success).toBe(true);
    expect(walletRes.body.data.pending_balance).toBeGreaterThan(0);
    expect(walletRes.body.data.transactions.length).toBeGreaterThan(0);
  });

  // Step 11: Seller initiates paid ad boost for listing (Phase 3)
  it('Step 11: Seller initiates paid ad boost for listing', async () => {
    const featureRes = await request(app.getHttpServer())
      .post(`/books/${createdBookId}/feature`)
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({
        package_type: 'urgent_3d',
      })
      .expect(201);

    expect(featureRes.body.success).toBe(true);
    expect(featureRes.body.data.requires_payment).toBe(true);
    expect(featureRes.body.data.transaction_id).toBeTruthy();
  });
});

