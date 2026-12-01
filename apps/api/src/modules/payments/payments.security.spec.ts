import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import * as cookieParser from 'cookie-parser';
import { AppModule } from '../../app.module';
import { ResponseInterceptor } from '../../common/response.interceptor';
import { HttpExceptionFilter } from '../../common/http-exception.filter';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../common/prisma.service';
import { createTestPrismaService } from '../../test/test-db.helper';
import { OrdersRepository } from '../orders/orders.repository';
import { SslCommerzProvider } from './sslcommerz.provider';
import { BookCondition, BookStatus, FeaturedPackage, PaymentMethod } from '@boi-hat/shared-types';
import { v4 as uuidv4 } from 'uuid';

const TEST_ACCESS_SECRET = 'test_access_secret_minimum_32_characters_long_2026';
const TEST_REFRESH_SECRET = 'test_refresh_secret_minimum_32_characters_long_2026';

describe('Payments Security Hardening (Issues 1-5)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ordersRepo: OrdersRepository;
  let sslCommerz: SslCommerzProvider;
  let buyerToken: string;
  let sellerToken: string;
  let buyerId: string;
  let sellerId: string;
  let testOrderId: string;
  let testOrderTotal: number;
  let sellerBookId: string;

  const originalEnv = { ...process.env };

  beforeAll(async () => {
    process.env.NODE_ENV = 'development';
    process.env.ALLOW_DEV_CODE = 'true';
    process.env.JWT_ACCESS_SECRET = TEST_ACCESS_SECRET;
    process.env.JWT_REFRESH_SECRET = TEST_REFRESH_SECRET;
    process.env.WEB_URL = 'https://boihat.com';

    prisma = await createTestPrismaService();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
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

    ordersRepo = app.get(OrdersRepository);
    sslCommerz = app.get(SslCommerzProvider);
    const jwtService = app.get(JwtService);

    const suffix = uuidv4().slice(0, 8);
    buyerId = `u-paysec-buyer-${suffix}`;
    sellerId = `u-paysec-seller-${suffix}`;
    const buyerEmail = `${buyerId}@test.local`;
    const sellerEmail = `${sellerId}@test.local`;

    await prisma.user.createMany({
      data: [
        {
          id: buyerId,
          email: buyerEmail,
          name: 'PaySec Buyer',
          role: 'buyer',
          email_verified_at: new Date(),
          token_version: 1,
        },
        {
          id: sellerId,
          email: sellerEmail,
          name: 'PaySec Seller',
          role: 'seller',
          email_verified_at: new Date(),
          token_version: 1,
        },
      ],
    });

    buyerToken = jwtService.sign(
      { sub: buyerId, email: buyerEmail, role: 'buyer', token_version: 1 },
      { secret: TEST_ACCESS_SECRET, expiresIn: '1h' },
    );
    sellerToken = jwtService.sign(
      { sub: sellerId, email: sellerEmail, role: 'seller', token_version: 1 },
      { secret: TEST_ACCESS_SECRET, expiresIn: '1h' },
    );

    // Create an isolated book owned by seller in Postgres
    const sellerBook = await prisma.book.create({
      data: {
        id: `b-paysec-${uuidv4()}`,
        seller_id: sellerId,
        title_en: 'Payment Security Test Book',
        title_bn: 'পেমেন্ট সিকিউরিটি বই',
        description: 'Security test book',
        condition: BookCondition.GOOD as any,
        price: 380,
        stock_count: 1,
        status: BookStatus.ACTIVE as any,
      },
    });
    sellerBookId = sellerBook.id;

    // Create a real order owned by buyer in Postgres
    const order = await ordersRepo.createOrder({
      buyer_id: buyerId,
      seller_id: sellerId,
      book_id: sellerBookId,
      delivery_address: 'Uttara, Dhaka',
      payment_method: PaymentMethod.SSLCOMMERZ,
    });
    testOrderId = order.id;
    testOrderTotal = Number(order.total_amount);
  }, 30000);

  afterAll(async () => {
    if (sellerBookId) {
      await prisma.book.deleteMany({ where: { id: sellerBookId } }).catch(() => {});
    }
    await prisma.payment.deleteMany({ where: { user_id: { in: [buyerId, sellerId] } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: [buyerId, sellerId] } } }).catch(() => {});
    await app.close();
    await prisma.$disconnect();
    process.env = originalEnv;
  }, 30000);

  // ==========================================================================
  // Issue 1: /payments/mock/complete disabled in production & auth+ownership in dev
  // ==========================================================================
  describe('Issue 1: Mock payment endpoints', () => {
    it('requires authentication on POST /payments/mock/complete', async () => {
      await request(app.getHttpServer())
        .post('/payments/mock/complete')
        .send({ transaction_id: 'BH-TXN-FAKE', status: 'paid' })
        .expect(401);
    });

    it('enforces ownership on POST /payments/mock/complete in non-production', async () => {
      const initRes = await request(app.getHttpServer())
        .post('/payments/init')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ order_id: testOrderId })
        .expect(201);

      const tranId = initRes.body.data.transaction_id;

      // Seller does not own buyer's payment -> 403
      await request(app.getHttpServer())
        .post('/payments/mock/complete')
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({ transaction_id: tranId, status: 'paid' })
        .expect(403);
    });

    it('disables POST /payments/mock/complete completely when NODE_ENV=production (404)', async () => {
      const initRes = await request(app.getHttpServer())
        .post('/payments/init')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ order_id: testOrderId })
        .expect(201);
      const realTranId = initRes.body.data.transaction_id;

      const prevEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      try {
        await request(app.getHttpServer())
          .post('/payments/mock/complete')
          .set('Authorization', `Bearer ${buyerToken}`)
          .send({ transaction_id: realTranId, status: 'paid' })
          .expect(404);
      } finally {
        process.env.NODE_ENV = prevEnv;
      }
    });
  });

  // ==========================================================================
  // Issue 2: Real SSLCommerz server-side validation (val_id, tran_id, amount, currency) + idempotency
  // ==========================================================================
  describe('Issue 2: Server-side SSLCommerz Order Validation API & idempotency', () => {
    it('rejects spoofed client status when server-side val_id validation fails or amount/currency mismatches', async () => {
      const initRes = await request(app.getHttpServer())
        .post('/payments/init')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ order_id: testOrderId })
        .expect(201);
      const tranId = initRes.body.data.transaction_id;

      // Missing val_id must fail even if client sends status: 'VALID'
      await request(app.getHttpServer())
        .post('/payments/sslcommerz/ipn')
        .send({ tran_id: tranId, status: 'VALID', amount: testOrderTotal })
        .expect(400);

      // Amount mismatch from SSLCommerz validation API must fail
      const validateSpy = jest
        .spyOn(sslCommerz as any, 'validateOrder')
        .mockResolvedValueOnce({
          status: 'VALID',
          tran_id: tranId,
          val_id: 'VAL-MISMATCH',
          amount: '1.00', // tampered amount
          currency: 'BDT',
        });

      await request(app.getHttpServer())
        .post('/payments/sslcommerz/ipn')
        .send({ tran_id: tranId, val_id: 'VAL-MISMATCH', status: 'VALID' })
        .expect(400);

      // Currency mismatch from SSLCommerz validation API must fail
      validateSpy.mockResolvedValueOnce({
        status: 'VALID',
        tran_id: tranId,
        val_id: 'VAL-BAD-CURR',
        amount: String(testOrderTotal),
        currency: 'USD',
      });

      await request(app.getHttpServer())
        .post('/payments/sslcommerz/ipn')
        .send({ tran_id: tranId, val_id: 'VAL-BAD-CURR', status: 'VALID' })
        .expect(400);

      // Valid server-side response marks payment paid and is idempotent
      validateSpy.mockResolvedValue({
        status: 'VALID',
        tran_id: tranId,
        val_id: 'VAL-OK-123',
        amount: String(testOrderTotal),
        currency: 'BDT',
      });

      const ok1 = await request(app.getHttpServer())
        .post('/payments/sslcommerz/ipn')
        .send({ tran_id: tranId, val_id: 'VAL-OK-123', status: 'FAILED' }) // client status ignored; server validation wins
        .expect(201);
      expect(ok1.body.status ?? ok1.body.data?.status).toBe('paid');

      // Second identical IPN call is idempotent and does not call validateOrder again or fail
      const callCountBefore = validateSpy.mock.calls.length;
      const ok2 = await request(app.getHttpServer())
        .post('/payments/sslcommerz/ipn')
        .send({ tran_id: tranId, val_id: 'VAL-OK-123', status: 'VALID' })
        .expect(201);
      expect(ok2.body.status ?? ok2.body.data?.status).toBe('paid');
      expect(validateSpy.mock.calls.length).toBe(callCountBefore);

      validateSpy.mockRestore();
    });
  });

  // ==========================================================================
  // Issue 3: Server-computed amount & ownership check on initPayment
  // ==========================================================================
  describe('Issue 3: Server-side amount calculation & ownership enforcement', () => {
    it('ignores client-supplied amount and computes amount from Order on server', async () => {
      const res = await request(app.getHttpServer())
        .post('/payments/init')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({
          order_id: testOrderId,
          amount: 1, // attacker tries to pay 1 BDT
        })
        .expect(201);

      expect(res.body.data.amount).toBe(testOrderTotal);
      expect(res.body.data.amount).not.toBe(1);
    });

    it('rejects initPayment when logged-in user does not own the order', async () => {
      await request(app.getHttpServer())
        .post('/payments/init')
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({ order_id: testOrderId })
        .expect(403);
    });

    it('computes feature package amount on server and enforces book ownership', async () => {
      // Buyer does not own seller's book -> 403
      await request(app.getHttpServer())
        .post('/payments/init')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({
          book_id: sellerBookId,
          ad_package: FeaturedPackage.FEATURED_5D,
          amount: 1,
        })
        .expect(403);

      // Seller owns the book -> 201 with server price 35 BDT (ignoring client amount: 1)
      const res = await request(app.getHttpServer())
        .post('/payments/init')
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({
          book_id: sellerBookId,
          ad_package: FeaturedPackage.FEATURED_5D,
          amount: 1,
        })
        .expect(201);

      expect(res.body.data.amount).toBe(35);
    });
  });

  // ==========================================================================
  // Issue 4: Remove open redirect on payment callback endpoints
  // ==========================================================================
  describe('Issue 4: Open redirect prevention', () => {
    it('ignores attacker redirect_url in /payments/sslcommerz/success and redirects only to whitelisted frontend URL', async () => {
      const initRes = await request(app.getHttpServer())
        .post('/payments/init')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ order_id: testOrderId })
        .expect(201);
      const tranId = initRes.body.data.transaction_id;

      const validateSpy = jest
        .spyOn(sslCommerz as any, 'validateOrder')
        .mockResolvedValue({
          status: 'VALID',
          tran_id: tranId,
          val_id: 'VAL-REDIR-1',
          amount: String(testOrderTotal),
          currency: 'BDT',
        });

      const res = await request(app.getHttpServer())
        .post('/payments/sslcommerz/success')
        .send({
          tran_id: tranId,
          val_id: 'VAL-REDIR-1',
          redirect_url: 'https://evil.example.com/phish',
        })
        .expect(302);

      const location = res.headers['location'] as string;
      expect(location).toBeDefined();
      expect(location).not.toContain('evil.example.com');
      expect(location.startsWith('https://boihat.com/')).toBe(true);

      validateSpy.mockRestore();
    });
  });

  // ==========================================================================
  // Issue 5: GET /payments/status/:tranId requires auth and ownership
  // ==========================================================================
  describe('Issue 5: GET /payments/status/:tranId auth & ownership', () => {
    it('rejects unauthenticated requests (401) and non-owner requests (403), allows owner (200)', async () => {
      const initRes = await request(app.getHttpServer())
        .post('/payments/init')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ order_id: testOrderId })
        .expect(201);
      const tranId = initRes.body.data.transaction_id;

      // Unauthenticated -> 401
      await request(app.getHttpServer())
        .get(`/payments/status/${tranId}`)
        .expect(401);

      // Non-owner (seller) -> 403
      await request(app.getHttpServer())
        .get(`/payments/status/${tranId}`)
        .set('Authorization', `Bearer ${sellerToken}`)
        .expect(403);

      // Owner (buyer) -> 200
      const okRes = await request(app.getHttpServer())
        .get(`/payments/status/${tranId}`)
        .set('Authorization', `Bearer ${buyerToken}`)
        .expect(200);
      expect(okRes.body.data.provider_transaction_id).toBe(tranId);
    });
  });
});
