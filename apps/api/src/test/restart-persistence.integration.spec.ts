import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { v4 as uuidv4 } from 'uuid';
import { AppModule } from '../app.module';
import { PrismaService } from '../common/prisma.service';
import { createTestPrismaService } from './test-db.helper';
import { UsersRepository } from '../modules/users/users.repository';
import { MerchantsRepository } from '../modules/merchants/merchants.repository';
import { BooksRepository } from '../modules/books/books.repository';
import { MessagesRepository } from '../modules/messages/messages.repository';
import { OrdersRepository } from '../modules/orders/orders.repository';
import { CouriersRepository } from '../modules/couriers/couriers.repository';
import { PaymentsRepository } from '../modules/payments/payments.repository';
import { WalletRepository } from '../modules/wallet/wallet.repository';
import { RecommendationsRepository } from '../modules/recommendations/recommendations.repository';
import {
  BookCondition,
  BookStatus,
  CourierProvider,
  OrderStatus,
  PaymentMethod,
} from '@boi-hat/shared-types';

describe('Full App Restart Persistence Verification (Zero In-Memory State)', () => {
  const suffix = uuidv4().slice(0, 8);
  let sellerId: string;
  let buyerId: string;
  let shopId: string;
  let bookId: string;
  let conversationId: string;
  let orderId: string;
  let trackingId: string;
  let paymentTranId: string;
  let savedSearchId: string;

  async function bootApp(): Promise<{ app: INestApplication; prisma: PrismaService }> {
    process.env.NODE_ENV = 'development';
    process.env.JWT_ACCESS_SECRET = 'test_access_secret_minimum_32_characters_long_2026';
    process.env.JWT_REFRESH_SECRET = 'test_refresh_secret_minimum_32_characters_long_2026';

    const prisma = await createTestPrismaService();
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();

    const app = moduleFixture.createNestApplication();
    await app.init();
    return { app, prisma };
  }

  afterAll(async () => {
    const prisma = await createTestPrismaService();
    if (bookId) {
      await prisma.book.deleteMany({ where: { id: bookId } }).catch(() => {});
    }
    if (sellerId || buyerId) {
      const ids = [sellerId, buyerId].filter(Boolean);
      await prisma.payment.deleteMany({ where: { user_id: { in: ids } } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
    }
    await prisma.$disconnect();
  }, 30000);

  it('persists all domain entities across a complete NestJS application shutdown and cold restart', async () => {
    // ------------------------------------------------------------------
    // BOOT #1: Write data across every migrated module
    // ------------------------------------------------------------------
    const boot1 = await bootApp();
    try {
      const usersRepo = boot1.app.get(UsersRepository);
      const merchantsRepo = boot1.app.get(MerchantsRepository);
      const messagesRepo = boot1.app.get(MessagesRepository);
      const ordersRepo = boot1.app.get(OrdersRepository);
      const couriersRepo = boot1.app.get(CouriersRepository);
      const paymentsRepo = boot1.app.get(PaymentsRepository);
      const recRepo = boot1.app.get(RecommendationsRepository);

      const seller = await usersRepo.createUserFromVerification({
        name: 'Restart Seller',
        username: `rs_sel_${suffix}`,
        email: `rs_sel_${suffix}@test.local`,
      });
      const buyer = await usersRepo.createUserFromVerification({
        name: 'Restart Buyer',
        username: `rs_buy_${suffix}`,
        email: `rs_buy_${suffix}@test.local`,
      });
      sellerId = seller.id;
      buyerId = buyer.id;

      const shop = await merchantsRepo.createOrUpdateShopForUser(sellerId, {
        name: `Restart Books ${suffix}`,
        address: 'Nilkhet, Dhaka',
        contact_phone: '01711223344',
      });
      shopId = shop.id;

      const book = await boot1.prisma.book.create({
        data: {
          seller_id: sellerId,
          shop_id: shopId,
          title_en: `Restart Book ${suffix}`,
          title_bn: `রিস্টার্ট বই ${suffix}`,
          description: 'Book created before restart',
          condition: BookCondition.LIKE_NEW as any,
          price: 450,
          stock_count: 1,
          status: BookStatus.ACTIVE as any,
        },
      });
      bookId = book.id;

      const conv = await messagesRepo.getOrCreateConversation(buyerId, sellerId, bookId);
      conversationId = conv.id;
      await messagesRepo.sendMessage(conversationId, buyerId, 'Is this book still available?');

      const order = await ordersRepo.createOrder({
        buyer_id: buyerId,
        book_id: bookId,
        delivery_address: 'Dhanmondi, Dhaka',
        payment_method: PaymentMethod.SSLCOMMERZ,
      });
      orderId = order.id;

      paymentTranId = `BH-TXN-RESTART-${suffix}`;
      const payment = await paymentsRepo.createPaymentRecord({
        user_id: buyerId,
        order_id: orderId,
        amount: order.total_amount,
        currency: 'BDT',
        provider: 'sslcommerz',
        provider_transaction_id: paymentTranId,
        status: 'pending',
      });
      await paymentsRepo.updatePaymentStatus(payment.id, 'paid', { val_id: 'VAL-RESTART' });

      const parcel = await couriersRepo.createCourierParcel(
        {
          order_id: orderId,
          courier_provider: CourierProvider.PATHAO,
          recipient_name: 'Restart Buyer',
          recipient_phone: '01700001111',
          recipient_address: 'Dhanmondi, Dhaka',
          recipient_city: 'Dhaka',
        },
        order,
      );
      trackingId = parcel.tracking_id;

      await ordersRepo.updateOrderStatus(orderId, OrderStatus.DELIVERED, trackingId, {
        verifiedSource: 'courier_webhook',
      });

      const savedSearch = await recRepo.saveSearch(buyerId, { q: 'Humayun' }, true);
      savedSearchId = savedSearch.id;
      await recRepo.createNotification(buyerId, 'Order Delivered', 'Your book arrived!');
    } finally {
      // Full shutdown simulating process termination
      await boot1.app.close();
      await boot1.prisma.$disconnect();
    }

    // ------------------------------------------------------------------
    // BOOT #2: Brand new NestJS app instance — verify ZERO data loss
    // ------------------------------------------------------------------
    const boot2 = await bootApp();
    try {
      const usersRepo = boot2.app.get(UsersRepository);
      const merchantsRepo = boot2.app.get(MerchantsRepository);
      const booksRepo = boot2.app.get(BooksRepository);
      const messagesRepo = boot2.app.get(MessagesRepository);
      const ordersRepo = boot2.app.get(OrdersRepository);
      const couriersRepo = boot2.app.get(CouriersRepository);
      const paymentsRepo = boot2.app.get(PaymentsRepository);
      const walletRepo = boot2.app.get(WalletRepository);
      const recRepo = boot2.app.get(RecommendationsRepository);

      expect((await usersRepo.getUserById(sellerId))?.email).toBe(`rs_sel_${suffix}@test.local`);
      expect((await merchantsRepo.getShopByUserId(sellerId))?.id).toBe(shopId);
      expect((await booksRepo.getBookById(bookId))?.status).toBe(BookStatus.SOLD);

      const msgs = await messagesRepo.getMessages(conversationId);
      expect(msgs).toHaveLength(1);
      expect(msgs[0].text).toBe('Is this book still available?');

      const order = await ordersRepo.getOrderById(orderId);
      expect(order?.order_status).toBe(OrderStatus.DELIVERED);
      expect(order?.escrow_credited).toBe(true);

      const parcel = await couriersRepo.getCourierParcelByTrackingId(trackingId);
      expect(parcel?.order_id).toBe(orderId);

      const payment = await paymentsRepo.getPaymentByTransactionId(paymentTranId);
      expect(payment?.status).toBe('paid');

      const wallet = await walletRepo.getWalletSummary(sellerId);
      expect(wallet.pending_balance).toBe(450);
      expect(wallet.transactions.length).toBeGreaterThanOrEqual(1);

      const searches = await recRepo.getSavedSearches(buyerId);
      expect(searches.some((s) => s.id === savedSearchId)).toBe(true);

      const notifs = await recRepo.getNotifications(buyerId);
      expect(notifs.some((n) => n.title === 'Order Delivered')).toBe(true);
    } finally {
      await boot2.app.close();
      await boot2.prisma.$disconnect();
    }
  }, 60000);
});
