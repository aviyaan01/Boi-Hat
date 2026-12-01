import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as request from 'supertest';
import * as cookieParser from 'cookie-parser';
import { v4 as uuidv4 } from 'uuid';
import { AppModule } from '../app.module';
import { ResponseInterceptor } from '../common/response.interceptor';
import { HttpExceptionFilter } from '../common/http-exception.filter';
import { PrismaService } from '../common/prisma.service';
import { createTestPrismaService } from './test-db.helper';
import { OrdersRepository } from '../modules/orders/orders.repository';
import { WalletRepository } from '../modules/wallet/wallet.repository';
import { AdsRepository } from '../modules/ads/ads.repository';
import { ScheduledJobsService } from '../common/scheduled-jobs.service';
import {
  BookCondition,
  BookStatus,
  FeaturedPackage,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  PayoutMethod,
  PayoutStatus,
} from '@boi-hat/shared-types';

const TEST_ACCESS_SECRET = 'test_access_secret_minimum_32_characters_long_2026';
const TEST_REFRESH_SECRET = 'test_refresh_secret_minimum_32_characters_long_2026';

describe('Disputes, Payout Admin Flows & Scheduled Jobs Integration (Postgres)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ordersRepo: OrdersRepository;
  let walletRepo: WalletRepository;
  let adsRepo: AdsRepository;
  let cronService: ScheduledJobsService;

  let buyerId: string;
  let sellerId: string;
  let adminId: string;
  let buyerToken: string;
  let sellerToken: string;
  let adminToken: string;
  const createdBookIds: string[] = [];
  const originalEnv = { ...process.env };

  async function createBook(price = 400) {
    const book = await prisma.book.create({
      data: {
        id: `b-dpc-${uuidv4()}`,
        seller_id: sellerId,
        title_en: 'Dispute Payout Test Book',
        title_bn: 'ডিসপিউট টেস্ট বই',
        description: 'Integration test book',
        condition: BookCondition.GOOD as any,
        price,
        stock_count: 1,
        status: BookStatus.ACTIVE as any,
      },
    });
    createdBookIds.push(book.id);
    return book;
  }

  beforeAll(async () => {
    process.env.NODE_ENV = 'development';
    process.env.JWT_ACCESS_SECRET = TEST_ACCESS_SECRET;
    process.env.JWT_REFRESH_SECRET = TEST_REFRESH_SECRET;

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
    walletRepo = app.get(WalletRepository);
    adsRepo = app.get(AdsRepository);
    cronService = app.get(ScheduledJobsService);
    const jwtService = app.get(JwtService);

    const suffix = uuidv4().slice(0, 8);
    buyerId = `u-dpc-buyer-${suffix}`;
    sellerId = `u-dpc-seller-${suffix}`;
    adminId = `u-dpc-admin-${suffix}`;

    await prisma.user.createMany({
      data: [
        { id: buyerId, email: `${buyerId}@test.local`, name: 'DPC Buyer', role: 'buyer', email_verified_at: new Date(), token_version: 1 },
        { id: sellerId, email: `${sellerId}@test.local`, name: 'DPC Seller', role: 'seller', email_verified_at: new Date(), token_version: 1 },
        { id: adminId, email: `${adminId}@test.local`, name: 'DPC Admin', role: 'admin', email_verified_at: new Date(), token_version: 1 },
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
  }, 30000);

  afterAll(async () => {
    if (createdBookIds.length > 0) {
      await prisma.book.deleteMany({ where: { id: { in: createdBookIds } } }).catch(() => {});
    }
    await prisma.user
      .deleteMany({ where: { id: { in: [buyerId, sellerId, adminId] } } })
      .catch(() => {});
    await app.close();
    await prisma.$disconnect();
    process.env = originalEnv;
  }, 30000);

  it('1. Dispute creates record with evidence, holds escrow past 48h, and admin can resolve (refund_buyer & release_to_seller)', async () => {
    // 1a. Refund buyer flow
    const book1 = await createBook(400);
    const order1 = await ordersRepo.createOrder({
      buyer_id: buyerId,
      book_id: book1.id,
      delivery_address: 'Dhanmondi, Dhaka',
      payment_method: PaymentMethod.COD,
    });
    await ordersRepo.updateOrderStatus(order1.id, OrderStatus.DELIVERED, 'TRK-D1', {
      verifiedSource: 'courier_webhook',
    });

    const disputeRes1 = await request(app.getHttpServer())
      .post(`/orders/${order1.id}/dispute`)
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({
        reason: 'Pages are torn and missing',
        evidence: ['https://cdn.example.com/photo1.jpg'],
      })
      .expect(201);

    const disputeId1 = disputeRes1.body.data.dispute.id;
    expect(disputeRes1.body.data.dispute.evidence).toEqual(['https://cdn.example.com/photo1.jpg']);
    expect(disputeRes1.body.data.order.order_status).toBe(OrderStatus.DISPUTED);

    // Expire 48h window and run escrow release -> must HOLD funds while disputed
    await ordersRepo.updateOrder(order1.id, {
      dispute_window_expires_at: new Date(Date.now() - 60_000),
    });
    await walletRepo.releaseExpiredDisputes();

    const walletHeld = await walletRepo.getOrCreateWallet(sellerId);
    expect(walletHeld.pending_balance).toBe(400);
    expect(walletHeld.available_balance).toBe(0);

    // Non-admin cannot resolve dispute
    await request(app.getHttpServer())
      .post(`/admin/disputes/${disputeId1}/resolve`)
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({ resolution: 'release_to_seller' })
      .expect(403);

    // Admin resolves in favor of buyer (refund)
    const resolve1 = await request(app.getHttpServer())
      .post(`/admin/disputes/${disputeId1}/resolve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ resolution: 'refund_buyer', resolution_notes: 'Verified torn pages' })
      .expect(201);

    expect(resolve1.body.data.dispute.status).toBe('resolved_buyer');
    expect(resolve1.body.data.order.order_status).toBe(OrderStatus.CANCELLED);
    expect(resolve1.body.data.order.payment_status).toBe(PaymentStatus.REFUNDED);

    const walletAfterRefund = await walletRepo.getOrCreateWallet(sellerId);
    expect(walletAfterRefund.pending_balance).toBe(0);
    expect(walletAfterRefund.available_balance).toBe(0);

    // 1b. Release to seller flow
    const book2 = await createBook(350);
    const order2 = await ordersRepo.createOrder({
      buyer_id: buyerId,
      book_id: book2.id,
      delivery_address: 'Uttara, Dhaka',
      payment_method: PaymentMethod.COD,
    });
    await ordersRepo.updateOrderStatus(order2.id, OrderStatus.DELIVERED, 'TRK-D2', {
      verifiedSource: 'courier_webhook',
    });

    const disputeRes2 = await request(app.getHttpServer())
      .post(`/orders/${order2.id}/dispute`)
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ reason: 'Minor cover crease' })
      .expect(201);

    const disputeId2 = disputeRes2.body.data.dispute.id;
    const resolve2 = await request(app.getHttpServer())
      .post(`/admin/disputes/${disputeId2}/resolve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ resolution: 'release_to_seller', resolution_notes: 'Book matches listed condition' })
      .expect(201);

    expect(resolve2.body.data.dispute.status).toBe('resolved_seller');
    expect(resolve2.body.data.order.order_status).toBe(OrderStatus.DELIVERED);

    const walletAfterRelease = await walletRepo.getOrCreateWallet(sellerId);
    expect(walletAfterRelease.pending_balance).toBe(0);
    expect(walletAfterRelease.available_balance).toBe(350);
  }, 60000);

  it('2. Payout validates DTO (positive, >= 100), checks balance in tx, and supports admin approve/reject/mark-paid', async () => {
    const wallet = await walletRepo.getOrCreateWallet(sellerId);
    await prisma.sellerWallet.update({
      where: { id: wallet.id },
      data: { available_balance: 1000 },
    });

    // Reject negative and sub-100 amounts via DTO ValidationPipe
    await request(app.getHttpServer())
      .post('/wallet/payout-request')
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({ amount: -50, method: PayoutMethod.BKASH, account_number: '01711111111' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/wallet/payout-request')
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({ amount: 50, method: PayoutMethod.BKASH, account_number: '01711111111' })
      .expect(400);

    // Valid payout #1 -> admin rejects -> balance refunded
    const p1Res = await request(app.getHttpServer())
      .post('/wallet/payout-request')
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({ amount: 400, method: PayoutMethod.BKASH, account_number: '01711111111' })
      .expect(201);
    const p1Id = p1Res.body.data.id;
    expect((await walletRepo.getOrCreateWallet(sellerId)).available_balance).toBe(600);

    const rejectRes = await request(app.getHttpServer())
      .patch(`/admin/payouts/${p1Id}/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(rejectRes.body.data.status).toBe(PayoutStatus.REJECTED);
    expect((await walletRepo.getOrCreateWallet(sellerId)).available_balance).toBe(1000);

    // Valid payout #2 -> admin approves (processing) -> admin marks paid
    const p2Res = await request(app.getHttpServer())
      .post('/wallet/payout-request')
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({ amount: 300, method: PayoutMethod.BKASH, account_number: '01722222222' })
      .expect(201);
    const p2Id = p2Res.body.data.id;

    const approveRes = await request(app.getHttpServer())
      .patch(`/admin/payouts/${p2Id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(approveRes.body.data.status).toBe(PayoutStatus.PROCESSING);

    const paidRes = await request(app.getHttpServer())
      .patch(`/admin/payouts/${p2Id}/mark-paid`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(paidRes.body.data.status).toBe(PayoutStatus.PAID);
    expect(paidRes.body.data.processed_at).toBeTruthy();
    expect((await walletRepo.getOrCreateWallet(sellerId)).available_balance).toBe(700);
  }, 60000);

  it('3. POST /wallet/release-pending is admin-only and ScheduledJobsService releases escrow & expires ads', async () => {
    // Non-admin receives 403
    await request(app.getHttpServer())
      .post('/wallet/release-pending')
      .set('Authorization', `Bearer ${sellerToken}`)
      .expect(403);

    // Admin receives 201
    await request(app.getHttpServer())
      .post('/wallet/release-pending')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(201);

    // Create an expired ad and verify cron job expires it
    const book = await createBook(260);
    const ad = await adsRepo.createFeaturedAd(sellerId, book.id, FeaturedPackage.URGENT_3D);
    await prisma.featuredAd.update({
      where: { id: ad.id },
      data: { expires_at: new Date(Date.now() - 60_000) },
    });

    const adCronRes = await cronService.handleExpireFeaturedAds();
    expect(adCronRes.expiredCount).toBeGreaterThanOrEqual(1);
    const refreshedBook = await prisma.book.findUnique({ where: { id: book.id } });
    expect(refreshedBook?.is_featured).toBe(false);

    // Create an expired non-disputed delivered order and verify cron job releases escrow
    const order = await ordersRepo.createOrder({
      buyer_id: buyerId,
      book_id: book.id,
      delivery_address: 'Mirpur, Dhaka',
      payment_method: PaymentMethod.COD,
    });
    await ordersRepo.updateOrderStatus(order.id, OrderStatus.DELIVERED, 'TRK-CRON', {
      verifiedSource: 'courier_webhook',
    });
    await ordersRepo.updateOrder(order.id, {
      dispute_window_expires_at: new Date(Date.now() - 60_000),
    });

    const escrowCronRes = await cronService.handleReleaseExpiredEscrow();
    expect(escrowCronRes.releasedCount).toBeGreaterThanOrEqual(1);
  }, 60000);
});
