import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import * as cookieParser from 'cookie-parser';
import * as crypto from 'crypto';
import { AppModule } from '../../app.module';
import { ResponseInterceptor } from '../../common/response.interceptor';
import { HttpExceptionFilter } from '../../common/http-exception.filter';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../common/prisma.service';
import { createTestPrismaService } from '../../test/test-db.helper';
import { BooksRepository } from '../books/books.repository';
import { WalletRepository } from '../wallet/wallet.repository';
import { v4 as uuidv4 } from 'uuid';
import {
  BookCondition,
  BookStatus,
  CourierParcelStatus,
  CourierProvider,
  OrderStatus,
  PaymentMethod,
} from '@boi-hat/shared-types';

const TEST_ACCESS_SECRET = 'test_access_secret_minimum_32_characters_long_2026';
const TEST_REFRESH_SECRET = 'test_refresh_secret_minimum_32_characters_long_2026';
const PATHAO_SECRET = 'pathao_test_webhook_secret_2026';
const STEADFAST_SECRET = 'steadfast_test_webhook_secret_2026';
const REDX_SECRET = 'redx_test_webhook_secret_2026';

describe('Order & Courier Trust Hardening (Issues 1-5)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let booksRepo: BooksRepository;
  let walletRepo: WalletRepository;
  let buyerToken: string;
  let sellerToken: string;
  let adminToken: string;
  let buyerId: string;
  let sellerId: string;
  let adminId: string;
  let sellerBooks: any[];

  const originalEnv = { ...process.env };

  beforeAll(async () => {
    process.env.NODE_ENV = 'development';
    process.env.ALLOW_DEV_CODE = 'true';
    process.env.JWT_ACCESS_SECRET = TEST_ACCESS_SECRET;
    process.env.JWT_REFRESH_SECRET = TEST_REFRESH_SECRET;
    process.env.PATHAO_WEBHOOK_SECRET = PATHAO_SECRET;
    process.env.STEADFAST_WEBHOOK_SECRET = STEADFAST_SECRET;
    process.env.REDX_WEBHOOK_SECRET = REDX_SECRET;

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

    booksRepo = app.get(BooksRepository);
    walletRepo = app.get(WalletRepository);
    const jwtService = app.get(JwtService);

    const suffix = uuidv4().slice(0, 8);
    buyerId = `u-ocsec-buyer-${suffix}`;
    sellerId = `u-ocsec-seller-${suffix}`;
    adminId = `u-ocsec-admin-${suffix}`;

    await prisma.user.createMany({
      data: [
        {
          id: buyerId,
          email: `${buyerId}@test.local`,
          name: 'OCSec Buyer',
          role: 'buyer',
          email_verified_at: new Date(),
          token_version: 1,
        },
        {
          id: sellerId,
          email: `${sellerId}@test.local`,
          name: 'OCSec Seller',
          role: 'seller',
          email_verified_at: new Date(),
          token_version: 1,
        },
        {
          id: adminId,
          email: `${adminId}@test.local`,
          name: 'OCSec Admin',
          role: 'admin',
          email_verified_at: new Date(),
          token_version: 1,
        },
      ],
    });

    buyerToken = jwtService.sign(
      { sub: buyerId, email: `${buyerId}@test.local`, role: 'buyer', token_version: 1 },
      { secret: TEST_ACCESS_SECRET, expiresIn: '1h' },
    );
    sellerToken = jwtService.sign(
      { sub: sellerId, email: `${sellerId}@test.local`, role: 'seller', token_version: 1 },
      { secret: TEST_ACCESS_SECRET, expiresIn: '1h' },
    );
    adminToken = jwtService.sign(
      { sub: adminId, email: `${adminId}@test.local`, role: 'admin', token_version: 1 },
      { secret: TEST_ACCESS_SECRET, expiresIn: '1h' },
    );

    // Create 7 isolated active books owned by seller in Postgres
    sellerBooks = [];
    for (let i = 0; i < 7; i++) {
      const created = await prisma.book.create({
        data: {
          id: `b-ocsec-${i}-${uuidv4()}`,
          seller_id: sellerId,
          title_en: `Order Security Book ${i}`,
          title_bn: `অর্ডার সিকিউরিটি বই ${i}`,
          description: 'Test book for order & courier trust hardening',
          condition: BookCondition.GOOD as any,
          price: 300 + i * 20,
          stock_count: 1,
          status: BookStatus.ACTIVE as any,
        },
      });
      sellerBooks.push(created);
    }
  }, 30000);

  afterAll(async () => {
    if (sellerBooks?.length) {
      await prisma.book
        .deleteMany({ where: { id: { in: sellerBooks.map((b) => b.id) } } })
        .catch(() => {});
    }
    await prisma.user
      .deleteMany({ where: { id: { in: [buyerId, sellerId, adminId] } } })
      .catch(() => {});
    await app.close();
    await prisma.$disconnect();
    process.env = originalEnv;
  }, 30000);

  function signPayload(secret: string, payload: any): string {
    return crypto.createHmac('sha256', secret).update(JSON.stringify(payload)).digest('hex');
  }

  // ==========================================================================
  // Issue 1: Courier webhook signature verification & mock simulate protection
  // ==========================================================================
  describe('Issue 1: Courier webhook signatures & mock simulate endpoint', () => {
    it('rejects Pathao, Steadfast, and RedX webhooks without valid signatures', async () => {
      await request(app.getHttpServer())
        .post('/couriers/webhooks/pathao')
        .send({ tracking_id: 'PT-FAKE', event: 'delivered' })
        .expect(401);

      await request(app.getHttpServer())
        .post('/couriers/webhooks/pathao')
        .set('x-pathao-signature', 'wrong_signature')
        .send({ tracking_id: 'PT-FAKE', event: 'delivered' })
        .expect(401);

      await request(app.getHttpServer())
        .post('/couriers/webhooks/steadfast')
        .send({ tracking_code: 'SF-FAKE', status: 'delivered' })
        .expect(401);

      await request(app.getHttpServer())
        .post('/couriers/webhooks/redx')
        .send({ tracking_id: 'REDX-FAKE', status: 'delivered' })
        .expect(401);
    });

    it('requires admin auth on POST /couriers/mock/simulate and disables it in production (404)', async () => {
      // Unauthenticated -> 401
      await request(app.getHttpServer())
        .post('/couriers/mock/simulate')
        .send({ tracking_id: 'PT-1', status: CourierParcelStatus.DELIVERED })
        .expect(401);

      // Non-admin (buyer) -> 403
      await request(app.getHttpServer())
        .post('/couriers/mock/simulate')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ tracking_id: 'PT-1', status: CourierParcelStatus.DELIVERED })
        .expect(403);

      // Production -> 404 even for admin
      const prevEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      try {
        await request(app.getHttpServer())
          .post('/couriers/mock/simulate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ tracking_id: 'PT-1', status: CourierParcelStatus.DELIVERED })
          .expect(404);
      } finally {
        process.env.NODE_ENV = prevEnv;
      }
    });
  });

  // ==========================================================================
  // Issue 2: Strict Order State Machine & No Self-Purchase
  // ==========================================================================
  describe('Issue 2: Strict order status state machine & self-purchase block', () => {
    it('prevents a user from buying their own book', async () => {
      const ownBook = sellerBooks[0];
      await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({
          book_id: ownBook.id,
          delivery_address: 'Dhanmondi, Dhaka',
          payment_method: PaymentMethod.COD,
        })
        .expect(400);
    });

    it('enforces role-based transitions: buyer cannot ship or mark DELIVERED; cannot cancel after shipping; only seller can ship', async () => {
      const book = sellerBooks[1];
      const orderRes = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({
          book_id: book.id,
          delivery_address: 'Dhanmondi, Dhaka',
          payment_method: PaymentMethod.COD,
        })
        .expect(201);
      const orderId = orderRes.body.data.id;

      // Buyer CANNOT mark CONFIRMED, SHIPPED, or DELIVERED
      await request(app.getHttpServer())
        .patch(`/orders/${orderId}/status`)
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ status: OrderStatus.CONFIRMED })
        .expect(403);

      await request(app.getHttpServer())
        .patch(`/orders/${orderId}/status`)
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ status: OrderStatus.SHIPPED })
        .expect(403);

      await request(app.getHttpServer())
        .patch(`/orders/${orderId}/status`)
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ status: OrderStatus.DELIVERED })
        .expect(403);

      // Seller confirms and ships
      await request(app.getHttpServer())
        .patch(`/orders/${orderId}/status`)
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({ status: OrderStatus.CONFIRMED })
        .expect(200);

      await request(app.getHttpServer())
        .patch(`/orders/${orderId}/status`)
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({ status: OrderStatus.SHIPPED, courier_tracking_id: 'TRK-SM-1' })
        .expect(200);

      // Seller CANNOT mark DELIVERED
      await request(app.getHttpServer())
        .patch(`/orders/${orderId}/status`)
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({ status: OrderStatus.DELIVERED })
        .expect(403);

      // Buyer CANNOT cancel after shipping
      await request(app.getHttpServer())
        .patch(`/orders/${orderId}/status`)
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ status: OrderStatus.CANCELLED })
        .expect(400);

      // Buyer CANNOT mark DELIVERED even after shipping
      await request(app.getHttpServer())
        .patch(`/orders/${orderId}/status`)
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ status: OrderStatus.DELIVERED })
        .expect(403);

      // Admin CAN mark DELIVERED
      const deliveredRes = await request(app.getHttpServer())
        .patch(`/orders/${orderId}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: OrderStatus.DELIVERED })
        .expect(200);
      expect(deliveredRes.body.data.order_status).toBe(OrderStatus.DELIVERED);

      // Buyer CAN confirm receipt once DELIVERED
      const receiptRes = await request(app.getHttpServer())
        .post(`/orders/${orderId}/confirm-receipt`)
        .set('Authorization', `Bearer ${buyerToken}`)
        .expect(200);
      expect(receiptRes.body.data.buyer_confirmed_at).toBeTruthy();
    });

    it('allows buyer to cancel before shipping and restores book availability', async () => {
      const book = sellerBooks[2];
      const orderRes = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({
          book_id: book.id,
          delivery_address: 'Uttara, Dhaka',
          payment_method: PaymentMethod.COD,
        })
        .expect(201);
      const orderId = orderRes.body.data.id;

      await request(app.getHttpServer())
        .patch(`/orders/${orderId}/status`)
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ status: OrderStatus.CANCELLED })
        .expect(200);

      const restoredBook = await booksRepo.getBookById(book.id);
      expect(restoredBook?.status).toBe(BookStatus.ACTIVE);
    });
  });

  // ==========================================================================
  // Issue 3: Wallet credit only on verified DELIVERED event, once (idempotent)
  // ==========================================================================
  describe('Issue 3: Idempotent wallet credit on verified DELIVERED only', () => {
    it('credits seller wallet strictly once when verified courier DELIVERED webhook fires multiple times', async () => {
      const book = sellerBooks[3];
      const walletBefore = await walletRepo.getOrCreateWallet(sellerId);
      const initialPending = walletBefore.pending_balance;

      const orderRes = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({
          book_id: book.id,
          delivery_address: 'Banani, Dhaka',
          payment_method: PaymentMethod.COD,
        })
        .expect(201);
      const orderId = orderRes.body.data.id;

      const parcelRes = await request(app.getHttpServer())
        .post('/couriers/parcels')
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({
          order_id: orderId,
          courier_provider: CourierProvider.PATHAO,
          recipient_name: 'Sabbir',
          recipient_phone: '01799998888',
          recipient_address: 'Banani, Dhaka',
          recipient_city: 'Dhaka',
        })
        .expect(201);
      const trackingId = parcelRes.body.data.tracking_id;

      const deliveredPayload = {
        tracking_id: trackingId,
        event: 'delivered',
        location: 'Banani',
      };
      const sig = signPayload(PATHAO_SECRET, deliveredPayload);

      // Fire verified DELIVERED webhook twice
      await request(app.getHttpServer())
        .post('/couriers/webhooks/pathao')
        .set('x-pathao-signature', sig)
        .send(deliveredPayload)
        .expect(201);

      await request(app.getHttpServer())
        .post('/couriers/webhooks/pathao')
        .set('x-pathao-signature', sig)
        .send(deliveredPayload)
        .expect(201);

      const walletAfter = await walletRepo.getOrCreateWallet(sellerId);
      expect(walletAfter.pending_balance - initialPending).toBe(book.price);
    });
  });

  // ==========================================================================
  // Issue 4: Atomic book reservation/stock decrement & prevent double orders
  // ==========================================================================
  describe('Issue 4: Atomic stock decrement & prevent double orders on one book', () => {
    it('marks single-stock book SOLD/reserved on order and rejects a second concurrent/subsequent order', async () => {
      const book = sellerBooks[4];

      const [res1, res2] = await Promise.all([
        request(app.getHttpServer())
          .post('/orders')
          .set('Authorization', `Bearer ${buyerToken}`)
          .send({
            book_id: book.id,
            delivery_address: 'Mirpur, Dhaka',
            payment_method: PaymentMethod.COD,
          }),
        request(app.getHttpServer())
          .post('/orders')
          .set('Authorization', `Bearer ${buyerToken}`)
          .send({
            book_id: book.id,
            delivery_address: 'Mirpur, Dhaka',
            payment_method: PaymentMethod.COD,
          }),
      ]);

      const statuses = [res1.status, res2.status].sort();
      expect(statuses).toEqual([201, 409]);

      const updatedBook = await booksRepo.getBookById(book.id);
      expect(updatedBook?.status).toBe(BookStatus.SOLD);
    });
  });

  // ==========================================================================
  // Issue 5: Delivery fee from config/courier rate, not hardcoded ৳60
  // ==========================================================================
  describe('Issue 5: Config & courier rate driven delivery fee', () => {
    it('computes outside-Dhaka delivery fee from courier rate instead of hardcoded 60', async () => {
      const book = sellerBooks[5];
      const res = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({
          book_id: book.id,
          delivery_address: 'Agrabad, Chattogram',
          delivery_city: 'Chattogram',
          payment_method: PaymentMethod.COD,
        })
        .expect(201);

      expect(res.body.data.delivery_fee).toBeGreaterThanOrEqual(120);
      expect(res.body.data.delivery_fee).not.toBe(60);
      expect(res.body.data.total_amount).toBe(book.price + res.body.data.delivery_fee);
    });

    it('respects DELIVERY_FEE_DHAKA env config override', async () => {
      const prevFee = process.env.DELIVERY_FEE_DHAKA;
      process.env.DELIVERY_FEE_DHAKA = '75';
      try {
        const book = sellerBooks[6];
        const res = await request(app.getHttpServer())
          .post('/orders')
          .set('Authorization', `Bearer ${buyerToken}`)
          .send({
            book_id: book.id,
            delivery_address: 'Gulshan, Dhaka',
            delivery_city: 'Dhaka',
            payment_method: PaymentMethod.COD,
          })
          .expect(201);

        expect(res.body.data.delivery_fee).toBe(75);
      } finally {
        if (prevFee === undefined) delete process.env.DELIVERY_FEE_DHAKA;
        else process.env.DELIVERY_FEE_DHAKA = prevFee;
      }
    });
  });
});
