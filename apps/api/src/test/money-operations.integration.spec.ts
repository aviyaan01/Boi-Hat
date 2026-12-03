import { ConflictException, BadRequestException } from '@nestjs/common';
import { v4 as uuidv4 } from 'uuid';
import { PrismaService } from '../common/prisma.service';
import { createTestPrismaService } from './test-db.helper';
import { OrdersRepository } from '../modules/orders/orders.repository';
import { PaymentsRepository } from '../modules/payments/payments.repository';
import { WalletRepository } from '../modules/wallet/wallet.repository';
import {
  BookCondition,
  BookStatus,
  FeaturedPackage,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  PayoutMethod,
} from '@boi-hat/shared-types';

describe('Money Operations Concurrency & Idempotency Integration (Postgres)', () => {
  let prisma: PrismaService;
  let ordersRepo: OrdersRepository;
  let paymentsRepo: PaymentsRepository;
  let walletRepo: WalletRepository;

  const createdUserIds: string[] = [];
  const createdBookIds: string[] = [];

  async function createTestUser(role: 'buyer' | 'seller') {
    const id = `u-money-${role}-${uuidv4()}`;
    const user = await prisma.user.create({
      data: {
        id,
        username: `${id}@test.boihat.local`,
        name: `Test ${role} ${id.slice(-6)}`,
        role,
        city: 'Dhaka',
      },
    });
    createdUserIds.push(user.id);
    return user;
  }

  async function createTestBook(sellerId: string, price = 350, stockCount = 1) {
    const id = `b-money-${uuidv4()}`;
    const book = await prisma.book.create({
      data: {
        id,
        seller_id: sellerId,
        title_en: `Concurrency Book ${id.slice(-6)}`,
        title_bn: `à¦•à¦¨à¦•à¦¾à¦°à§‡à¦¨à§à¦¸à¦¿ à¦¬à¦‡ ${id.slice(-6)}`,
        description: 'Integration test book for transactional money operations',
        condition: BookCondition.GOOD as any,
        price,
        stock_count: stockCount,
        status: BookStatus.ACTIVE as any,
      },
    });
    createdBookIds.push(book.id);
    return book;
  }

  beforeAll(async () => {
    prisma = await createTestPrismaService();
    ordersRepo = new OrdersRepository(prisma);
    paymentsRepo = new PaymentsRepository(prisma);
    walletRepo = new WalletRepository(prisma);
  }, 30000);

  afterAll(async () => {
    if (createdBookIds.length > 0) {
      await prisma.book.deleteMany({ where: { id: { in: createdBookIds } } }).catch(() => {});
    }
    if (createdUserIds.length > 0) {
      await prisma.payment.deleteMany({ where: { user_id: { in: createdUserIds } } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    }
    await prisma.$disconnect();
  }, 30000);

  it('1. Double payment: concurrent paid transitions confirm order / create FeaturedAd strictly once and cannot be downgraded', async () => {
    const seller = await createTestUser('seller');
    const buyer = await createTestUser('buyer');
    const book = await createTestBook(seller.id, 400, 1);

    // 1a. Order payment race
    const order = await ordersRepo.createOrder({
      buyer_id: buyer.id,
      book_id: book.id,
      delivery_address: 'Dhanmondi, Dhaka',
      payment_method: PaymentMethod.SSLCOMMERZ,
    });

    const orderPayment = await paymentsRepo.createPaymentRecord({
      user_id: buyer.id,
      order_id: order.id,
      amount: order.total_amount,
      currency: 'BDT',
      provider: 'sslcommerz',
      provider_transaction_id: `BH-TXN-RACE-ORD-${uuidv4()}`,
      status: 'pending',
    });

    const [p1, p2] = await Promise.all([
      paymentsRepo.updatePaymentStatus(orderPayment.id, 'paid', { val_id: 'VAL-1' }),
      paymentsRepo.updatePaymentStatus(orderPayment.id, 'paid', { val_id: 'VAL-2' }),
    ]);

    expect(p1?.status).toBe('paid');
    expect(p2?.status).toBe('paid');

    const refreshedOrder = await ordersRepo.getOrderById(order.id);
    expect(refreshedOrder?.payment_status).toBe(PaymentStatus.PAID);
    expect(refreshedOrder?.order_status).toBe(OrderStatus.CONFIRMED);

    // Subsequent failed callback must NEVER downgrade a paid payment
    const afterFail = await paymentsRepo.updatePaymentStatus(orderPayment.id, 'failed', {
      reason: 'late_webhook',
    });
    expect(afterFail?.status).toBe('paid');

    // 1b. FeaturedAd payment race (must create strictly 1 FeaturedAd row)
    const adBook = await createTestBook(seller.id, 250, 1);
    const adPayment = await paymentsRepo.createPaymentRecord({
      user_id: seller.id,
      book_id: adBook.id,
      ad_package: FeaturedPackage.FEATURED_5D,
      amount: 35,
      currency: 'BDT',
      provider: 'sslcommerz',
      provider_transaction_id: `BH-TXN-RACE-AD-${uuidv4()}`,
      status: 'pending',
    });

    const [ad1, ad2, ad3] = await Promise.all([
      paymentsRepo.updatePaymentStatus(adPayment.id, 'paid', { val_id: 'AD-1' }),
      paymentsRepo.updatePaymentStatus(adPayment.id, 'paid', { val_id: 'AD-2' }),
      paymentsRepo.updatePaymentStatus(adPayment.id, 'paid', { val_id: 'AD-3' }),
    ]);

    expect(ad1?.status).toBe('paid');
    expect(ad2?.status).toBe('paid');
    expect(ad3?.status).toBe('paid');

    const adCount = await prisma.featuredAd.count({ where: { payment_id: adPayment.id } });
    expect(adCount).toBe(1);

    const updatedAdBook = await prisma.book.findUnique({ where: { id: adBook.id } });
    expect(updatedAdBook?.is_featured).toBe(true);
  }, 60000);

  it('2. Double release & double credit: concurrent DELIVERED credits and concurrent releaseExpiredDisputes move funds strictly once', async () => {
    const seller = await createTestUser('seller');
    const buyer = await createTestUser('buyer');
    const book = await createTestBook(seller.id, 520, 1);

    const order = await ordersRepo.createOrder({
      buyer_id: buyer.id,
      book_id: book.id,
      delivery_address: 'Uttara, Dhaka',
      payment_method: PaymentMethod.COD,
    });

    // Fire 2 concurrent verified DELIVERED updates -> pending balance must be credited strictly ONCE
    await Promise.all([
      ordersRepo.updateOrderStatus(order.id, OrderStatus.DELIVERED, 'TRK-DBL-1', {
        verifiedSource: 'courier_webhook',
      }),
      ordersRepo.updateOrderStatus(order.id, OrderStatus.DELIVERED, 'TRK-DBL-1', {
        verifiedSource: 'courier_webhook',
      }),
    ]);

    const walletAfterCredit = await walletRepo.getOrCreateWallet(seller.id);
    expect(walletAfterCredit.pending_balance).toBe(520);
    expect(walletAfterCredit.available_balance).toBe(0);

    const creditTxCount = await prisma.walletTransaction.count({
      where: { idempotency_key: `escrow_credit:${order.id}` },
    });
    expect(creditTxCount).toBe(1);

    // Expire the 48h dispute window
    await ordersRepo.updateOrder(order.id, {
      dispute_window_expires_at: new Date(Date.now() - 60_000),
    });

    // Fire 2 concurrent releaseExpiredDisputes() calls -> must release strictly ONCE
    await Promise.all([
      walletRepo.releaseExpiredDisputes(),
      walletRepo.releaseExpiredDisputes(),
    ]);

    const walletAfterRelease = await walletRepo.getOrCreateWallet(seller.id);
    expect(walletAfterRelease.pending_balance).toBe(0);
    expect(walletAfterRelease.available_balance).toBe(520);

    const releaseTxCount = await prisma.walletTransaction.count({
      where: { idempotency_key: `escrow_release:${order.id}` },
    });
    expect(releaseTxCount).toBe(1);
  }, 60000);

  it('3. Concurrent orders on one book: only 1 succeeds, others fail with ConflictException, stock reaches 0 and status SOLD', async () => {
    const seller = await createTestUser('seller');
    const buyer1 = await createTestUser('buyer');
    const buyer2 = await createTestUser('buyer');
    const buyer3 = await createTestUser('buyer');
    const book = await createTestBook(seller.id, 300, 1);

    const results = await Promise.allSettled([
      ordersRepo.createOrder({
        buyer_id: buyer1.id,
        book_id: book.id,
        delivery_address: 'Mirpur, Dhaka',
      }),
      ordersRepo.createOrder({
        buyer_id: buyer2.id,
        book_id: book.id,
        delivery_address: 'Banani, Dhaka',
      }),
      ordersRepo.createOrder({
        buyer_id: buyer3.id,
        book_id: book.id,
        delivery_address: 'Gulshan, Dhaka',
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(2);
    for (const r of rejected) {
      expect(r.reason).toBeInstanceOf(ConflictException);
    }

    const orderCount = await prisma.order.count({ where: { book_id: book.id } });
    expect(orderCount).toBe(1);

    const finalBook = await prisma.book.findUnique({ where: { id: book.id } });
    expect(finalBook?.stock_count).toBe(0);
    expect(finalBook?.status).toBe(BookStatus.SOLD);
  }, 30000);

  it('4. Concurrent payouts: prevents overdraft when two simultaneous payout requests exceed available balance', async () => {
    const seller = await createTestUser('seller');
    const wallet = await walletRepo.getOrCreateWallet(seller.id);

    await prisma.sellerWallet.update({
      where: { id: wallet.id },
      data: { available_balance: 500 },
    });

    const results = await Promise.allSettled([
      walletRepo.requestPayout(seller.id, {
        amount: 400,
        method: PayoutMethod.BKASH,
        account_number: '01711111111',
      }),
      walletRepo.requestPayout(seller.id, {
        amount: 400,
        method: PayoutMethod.BKASH,
        account_number: '01711111111',
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(BadRequestException);

    const updatedWallet = await walletRepo.getOrCreateWallet(seller.id);
    expect(updatedWallet.available_balance).toBe(100);

    const payoutCount = await prisma.payoutRequest.count({ where: { wallet_id: wallet.id } });
    expect(payoutCount).toBe(1);
  }, 30000);
});
