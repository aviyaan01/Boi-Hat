import { Test, TestingModule } from '@nestjs/testing';
import { v4 as uuidv4 } from 'uuid';
import { WalletController } from './wallet.controller';
import { WalletRepository } from './wallet.repository';
import { OrdersRepository } from '../orders/orders.repository';
import { CommonModule } from '../../common/common.module';
import { PrismaService } from '../../common/prisma.service';
import { createTestPrismaService } from '../../test/test-db.helper';
import { ConfigModule } from '@nestjs/config';
import {
  BookCondition,
  BookStatus,
  OrderStatus,
  PayoutMethod,
  PayoutStatus,
} from '@boi-hat/shared-types';

describe('Seller Wallet & 48h Dispute Escrow (Phase 3)', () => {
  let controller: WalletController;
  let prisma: PrismaService;
  let walletRepo: WalletRepository;
  let ordersRepo: OrdersRepository;
  let seller: { id: string; username: string; name: string };
  let buyerId: string;
  const createdBookIds: string[] = [];

  async function createBook(price = 310) {
    const id = `b-wal-${uuidv4()}`;
    const book = await prisma.book.create({
      data: {
        id,
        seller_id: seller.id,
        title_en: 'Wallet Test Book',
        title_bn: 'à¦“à§Ÿà¦¾à¦²à§‡à¦Ÿ à¦Ÿà§‡à¦¸à§à¦Ÿ à¦¬à¦‡',
        description: 'Test book for wallet escrow',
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
      controllers: [WalletController],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();

    controller = module.get<WalletController>(WalletController);
    walletRepo = module.get<WalletRepository>(WalletRepository);
    ordersRepo = module.get<OrdersRepository>(OrdersRepository);

    const suffix = uuidv4().slice(0, 8);
    seller = {
      id: `u-wal-seller-${suffix}`,
      username: `u-wal-seller-${suffix}@test.local`,
      name: 'Wallet Seller',
    };
    buyerId = `u-wal-buyer-${suffix}`;

    await prisma.user.createMany({
      data: [
        { id: seller.id, username: seller.username, name: seller.name, role: 'seller' },
        { id: buyerId, username: `${buyerId}@test.local`, name: 'Wallet Buyer', role: 'buyer' },
      ],
    });
  }, 30000);

  afterAll(async () => {
    if (createdBookIds.length > 0) {
      await prisma.book.deleteMany({ where: { id: { in: createdBookIds } } }).catch(() => {});
    }
    await prisma.user.deleteMany({ where: { id: { in: [seller.id, buyerId] } } }).catch(() => {});
    await prisma.$disconnect();
  }, 30000);

  it('should return seller wallet summary with balances and transactions', async () => {
    const summary = await controller.getWallet({ user: seller });

    expect(summary).toBeDefined();
    expect(summary.user_id).toBe(seller.id);
    expect(typeof summary.available_balance).toBe('number');
    expect(typeof summary.pending_balance).toBe('number');
    expect(Array.isArray(summary.transactions)).toBe(true);
  });

  it('should credit pending balance when an order is marked DELIVERED', async () => {
    const beforeWallet = await walletRepo.getOrCreateWallet(seller.id);
    const initialPending = beforeWallet.pending_balance;
    const book = await createBook(330);

    const order = await ordersRepo.createOrder({
      buyer_id: buyerId,
      seller_id: seller.id,
      book_id: book.id,
      delivery_address: 'Mirpur-10, Dhaka',
    });

    await ordersRepo.updateOrderStatus(order.id, OrderStatus.DELIVERED, undefined, {
      verifiedSource: 'courier_webhook',
    });

    const afterWallet = await walletRepo.getOrCreateWallet(seller.id);
    expect(afterWallet.pending_balance).toBe(initialPending + order.price);
  });

  it('should release pending balance to available balance when 48h dispute window expires', async () => {
    const beforeSummary = await controller.getWallet({ user: seller });
    const book = await createBook(290);

    const order = await ordersRepo.createOrder({
      buyer_id: buyerId,
      seller_id: seller.id,
      book_id: book.id,
      delivery_address: 'Dhanmondi, Dhaka',
    });

    await ordersRepo.updateOrderStatus(order.id, OrderStatus.DELIVERED, undefined, {
      verifiedSource: 'courier_webhook',
    });
    await ordersRepo.updateOrder(order.id, {
      dispute_window_expires_at: new Date(Date.now() - 3600000),
    });

    const releaseRes = await controller.releasePendingFunds();
    expect(releaseRes.releasedCount).toBeGreaterThanOrEqual(1);

    const afterSummary = await controller.getWallet({ user: seller });
    expect(afterSummary.available_balance).toBeGreaterThan(beforeSummary.available_balance);
  });

  it('should allow valid payout request and deduct from available balance', async () => {
    const wallet = await walletRepo.getOrCreateWallet(seller.id);
    await prisma.sellerWallet.update({
      where: { id: wallet.id },
      data: { available_balance: 500 },
    });

    const payout = await controller.requestPayout(
      { user: seller },
      {
        amount: 250,
        method: PayoutMethod.BKASH,
        account_number: '01711111111',
      },
    );

    expect(payout.id).toBeDefined();
    expect(payout.amount).toBe(250);
    expect(payout.status).toBe(PayoutStatus.PENDING);

    const updatedWallet = await walletRepo.getOrCreateWallet(seller.id);
    expect(updatedWallet.available_balance).toBe(250);
  });

  it('should reject payout request below minimum threshold (à§³100) or exceeding balance', async () => {
    await expect(
      controller.requestPayout(
        { user: seller },
        {
          amount: 50,
          method: PayoutMethod.BKASH,
          account_number: '01711111111',
        },
      ),
    ).rejects.toThrow();

    await expect(
      controller.requestPayout(
        { user: seller },
        {
          amount: 9999999,
          method: PayoutMethod.BKASH,
          account_number: '01711111111',
        },
      ),
    ).rejects.toThrow();
  });
});
