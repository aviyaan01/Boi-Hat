import { Test, TestingModule } from '@nestjs/testing';
import { v4 as uuidv4 } from 'uuid';
import { PaymentsService } from './payments.service';
import { SslCommerzProvider } from './sslcommerz.provider';
import { ConfigModule } from '@nestjs/config';
import { CommonModule } from '../../common/common.module';
import { PrismaService } from '../../common/prisma.service';
import { createTestPrismaService } from '../../test/test-db.helper';
import { OrdersRepository } from '../orders/orders.repository';
import { BooksRepository } from '../books/books.repository';
import {
  BookCondition,
  BookStatus,
  FeaturedPackage,
  PaymentMethod,
} from '@boi-hat/shared-types';

describe('PaymentsService (Phase 3)', () => {
  let service: PaymentsService;
  let prisma: PrismaService;
  let ordersRepo: OrdersRepository;
  let booksRepo: BooksRepository;
  let sslCommerz: SslCommerzProvider;
  let sellerId: string;
  let buyerId: string;
  const createdBookIds: string[] = [];

  async function createBook(price = 340) {
    const id = `b-pay-${uuidv4()}`;
    const book = await prisma.book.create({
      data: {
        id,
        seller_id: sellerId,
        title_en: 'Payment Test Book',
        title_bn: 'à¦ªà§‡à¦®à§‡à¦¨à§à¦Ÿ à¦Ÿà§‡à¦¸à§à¦Ÿ à¦¬à¦‡',
        description: 'Test book for payments',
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
    prisma = await createTestPrismaService();

    const module: TestingModule = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), CommonModule],
      providers: [PaymentsService, SslCommerzProvider],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();

    service = module.get<PaymentsService>(PaymentsService);
    ordersRepo = module.get<OrdersRepository>(OrdersRepository);
    booksRepo = module.get<BooksRepository>(BooksRepository);
    sslCommerz = module.get<SslCommerzProvider>(SslCommerzProvider);

    const suffix = uuidv4().slice(0, 8);
    sellerId = `u-pay-seller-${suffix}`;
    buyerId = `u-pay-buyer-${suffix}`;
    await prisma.user.createMany({
      data: [
        { id: sellerId, username: `${sellerId}@test.local`, name: 'Pay Seller', role: 'seller' },
        { id: buyerId, username: `${buyerId}@test.local`, name: 'Pay Buyer', role: 'buyer' },
      ],
    });
  }, 30000);

  afterAll(async () => {
    if (createdBookIds.length > 0) {
      await prisma.book.deleteMany({ where: { id: { in: createdBookIds } } }).catch(() => {});
    }
    await prisma.payment.deleteMany({ where: { user_id: { in: [sellerId, buyerId] } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: [sellerId, buyerId] } } }).catch(() => {});
    await prisma.$disconnect();
  }, 30000);

  it('should initialize payment with server-computed amount and return transaction ID & gateway URL', async () => {
    const book = await createBook(350);
    const order = await ordersRepo.createOrder({
      buyer_id: buyerId,
      seller_id: sellerId,
      book_id: book.id,
      delivery_address: 'Uttara, Dhaka',
      payment_method: PaymentMethod.SSLCOMMERZ,
    });

    const res = await service.initPayment(buyerId, {
      order_id: order.id,
    });

    expect(res).toBeDefined();
    expect(res.payment_id).toBeDefined();
    expect(res.transaction_id).toMatch(/^BH-TXN-/);
    expect(res.gateway_url).toMatch(/mock-gateway|sslcommerz\.com/);
    expect(res.amount).toBe(Number(order.total_amount));
  });

  it('should process SSLCommerz webhook via server-side validation and activate ad idempotently', async () => {
    const book = await createBook(250);

    const init = await service.initPayment(sellerId, {
      book_id: book.id,
      ad_package: FeaturedPackage.FEATURED_5D,
    });

    const validationResponse = {
      tran_id: init.transaction_id,
      val_id: 'VAL-12345',
      amount: '35',
      currency: 'BDT',
      status: 'VALID',
      card_type: 'bKash',
    };

    const validateSpy = jest
      .spyOn(sslCommerz, 'validateOrder')
      .mockResolvedValue(validationResponse);

    // First webhook call
    const result1 = await service.handleWebhook({
      tran_id: init.transaction_id,
      val_id: 'VAL-12345',
    });
    expect(result1.success).toBe(true);
    expect(result1.status).toBe('paid');

    const payment = await service.getPaymentByTransactionId(init.transaction_id, sellerId);
    expect(payment.status).toBe('paid');
    expect(payment.raw_payload).toEqual(validationResponse);

    // Book should now be featured
    const updatedBook = await booksRepo.getBookById(book.id);
    expect(updatedBook?.is_featured).toBe(true);

    // Second webhook call (idempotent - should not error or call validateOrder again)
    const result2 = await service.handleWebhook({
      tran_id: init.transaction_id,
      val_id: 'VAL-12345',
    });
    expect(result2.status).toBe('paid');
    expect(validateSpy).toHaveBeenCalledTimes(1);
    validateSpy.mockRestore();
  });

  it('should handle mock complete simulation correctly for the payment owner', async () => {
    const book = await createBook(420);
    const order = await ordersRepo.createOrder({
      buyer_id: buyerId,
      seller_id: sellerId,
      book_id: book.id,
      delivery_address: 'Uttara, Dhaka',
      payment_method: PaymentMethod.SSLCOMMERZ,
    });

    const init = await service.initPayment(buyerId, {
      order_id: order.id,
    });

    const res = await service.handleMockComplete(buyerId, init.transaction_id, 'paid');
    expect(res.success).toBe(true);
    expect(res.payment?.status).toBe('paid');
  });
});
