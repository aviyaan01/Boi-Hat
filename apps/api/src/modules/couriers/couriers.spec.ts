import { Test, TestingModule } from '@nestjs/testing';
import { v4 as uuidv4 } from 'uuid';
import { CouriersController } from './couriers.controller';
import { CouriersService } from './couriers.service';
import { PathaoCourierProvider } from './providers/pathao.provider';
import { SteadfastCourierProvider } from './providers/steadfast.provider';
import { RedxCourierProvider } from './providers/redx.provider';
import { MockCourierProvider } from './providers/mock.provider';
import { CommonModule } from '../../common/common.module';
import { PrismaService } from '../../common/prisma.service';
import { createTestPrismaService } from '../../test/test-db.helper';
import { OrdersRepository } from '../orders/orders.repository';
import { WalletRepository } from '../wallet/wallet.repository';
import { ConfigModule } from '@nestjs/config';
import {
  BookCondition,
  BookStatus,
  CourierProvider,
  CourierParcelStatus,
  OrderStatus,
  WeightBucket,
} from '@boi-hat/shared-types';

describe('Couriers & Logistics Integration (Phase 4)', () => {
  let controller: CouriersController;
  let prisma: PrismaService;
  let ordersRepo: OrdersRepository;
  let walletRepo: WalletRepository;
  let seller: { id: string; username: string; name: string; phone: string };
  let buyer: { id: string; username: string; name: string; phone: string };
  const createdBookIds: string[] = [];

  async function createBook(price = 360) {
    const id = `b-cour-${uuidv4()}`;
    const book = await prisma.book.create({
      data: {
        id,
        seller_id: seller.id,
        title_en: 'Courier Test Book',
        title_bn: 'à¦•à§à¦°à¦¿à§Ÿà¦¾à¦° à¦Ÿà§‡à¦¸à§à¦Ÿ à¦¬à¦‡',
        description: 'Test book for courier integration',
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
    process.env.PATHAO_WEBHOOK_SECRET = 'test_pathao_secret_key';
    process.env.STEADFAST_WEBHOOK_SECRET = 'test_steadfast_secret_key';
    process.env.REDX_WEBHOOK_SECRET = 'test_redx_secret_key';

    prisma = await createTestPrismaService();

    const module: TestingModule = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), CommonModule],
      controllers: [CouriersController],
      providers: [
        CouriersService,
        PathaoCourierProvider,
        SteadfastCourierProvider,
        RedxCourierProvider,
        MockCourierProvider,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();

    controller = module.get<CouriersController>(CouriersController);
    ordersRepo = module.get<OrdersRepository>(OrdersRepository);
    walletRepo = module.get<WalletRepository>(WalletRepository);

    const suffix = uuidv4().slice(0, 8);
    seller = {
      id: `u-cour-seller-${suffix}`,
      username: `u-cour-seller-${suffix}@test.local`,
      name: 'Courier Seller',
      phone: '01711000001',
    };
    buyer = {
      id: `u-cour-buyer-${suffix}`,
      username: `u-cour-buyer-${suffix}@test.local`,
      name: 'Courier Buyer',
      phone: '01711000002',
    };

    await prisma.user.createMany({
      data: [
        { id: seller.id, username: seller.username, name: seller.name, role: 'seller' },
        { id: buyer.id, username: buyer.username, name: buyer.name, role: 'buyer' },
      ],
    });
  }, 30000);

  afterAll(async () => {
    if (createdBookIds.length > 0) {
      await prisma.book.deleteMany({ where: { id: { in: createdBookIds } } }).catch(() => {});
    }
    await prisma.user.deleteMany({ where: { id: { in: [seller.id, buyer.id] } } }).catch(() => {});
    await prisma.$disconnect();
  }, 30000);

  it('should calculate delivery fee correctly for Dhaka and outside Dhaka', async () => {
    const dhakaFee = await controller.getEstimate('Dhaka', WeightBucket.UNDER_300G, CourierProvider.PATHAO);
    expect(dhakaFee.inside_dhaka).toBe(true);
    expect(dhakaFee.delivery_fee).toBe(60);

    const outsideFee = await controller.getEstimate('Chittagong', WeightBucket.UNDER_300G, CourierProvider.PATHAO);
    expect(outsideFee.inside_dhaka).toBe(false);
    expect(outsideFee.delivery_fee).toBe(120);

    const heavyFee = await controller.getEstimate('Dhaka', WeightBucket.OVER_1KG, CourierProvider.STEADFAST);
    expect(heavyFee.delivery_fee).toBe(90);
  });

  it('should allow seller to book a courier parcel and update order', async () => {
    const book = await createBook(300);

    const order = await ordersRepo.createOrder({
      buyer_id: buyer.id,
      seller_id: seller.id,
      book_id: book.id,
      delivery_address: 'House 5, Road 2, Dhanmondi, Dhaka',
    });

    const parcel = await controller.createParcel(
      { user: seller },
      {
        order_id: order.id,
        courier_provider: CourierProvider.PATHAO,
        recipient_name: buyer.name,
        recipient_phone: buyer.phone,
        recipient_address: 'House 5, Road 2, Dhanmondi, Dhaka',
        recipient_city: 'Dhaka',
        recipient_area: 'Dhanmondi',
        item_weight: WeightBucket.UNDER_300G,
      },
    );

    expect(parcel.id).toBeDefined();
    expect(parcel.tracking_id).toMatch(/^PT-DHK-/);
    expect(parcel.courier_provider).toBe(CourierProvider.PATHAO);
    expect(parcel.timeline.length).toBeGreaterThanOrEqual(1);

    const updatedOrder = await ordersRepo.getOrderById(order.id);
    expect(updatedOrder?.courier_tracking_id).toBe(parcel.tracking_id);
    expect(updatedOrder?.courier_provider).toBe(CourierProvider.PATHAO);
  });

  it('should process courier webhook and advance order lifecycle to SHIPPED on picked_up', async () => {
    const book = await createBook(310);

    const order = await ordersRepo.createOrder({
      buyer_id: buyer.id,
      seller_id: seller.id,
      book_id: book.id,
      delivery_address: 'Gulshan-2, Dhaka',
    });

    const parcel = await controller.createParcel(
      { user: seller },
      {
        order_id: order.id,
        courier_provider: CourierProvider.PATHAO,
        recipient_name: buyer.name,
        recipient_phone: buyer.phone,
        recipient_address: 'Gulshan-2, Dhaka',
      },
    );

    const webhookRes = await controller.handlePathaoWebhook(
      {
        tracking_id: parcel.tracking_id,
        event: 'PickupCompleted',
        location: 'Shahbagh Hub',
      },
      { 'x-pathao-signature': 'test_pathao_secret_key' },
    );

    expect(webhookRes.success).toBe(true);

    const updatedParcel = await controller.getTracking(parcel.tracking_id);
    expect(updatedParcel.status).toBe(CourierParcelStatus.PICKED_UP);

    const updatedOrder = await ordersRepo.getOrderById(order.id);
    expect(updatedOrder?.order_status).toBe(OrderStatus.SHIPPED);
  });

  it('should auto-mark order DELIVERED, start 48h dispute window, and credit escrow when courier delivers', async () => {
    const book = await createBook(350);

    const order = await ordersRepo.createOrder({
      buyer_id: buyer.id,
      seller_id: seller.id,
      book_id: book.id,
      delivery_address: 'Banani DOHS, Dhaka',
    });

    const parcel = await controller.createParcel(
      { user: seller },
      {
        order_id: order.id,
        courier_provider: CourierProvider.STEADFAST,
        recipient_name: buyer.name,
        recipient_phone: buyer.phone,
        recipient_address: 'Banani DOHS, Dhaka',
      },
    );

    const webhookRes = await controller.handleSteadfastWebhook(
      {
        tracking_code: parcel.tracking_id,
        status: 'delivered',
        location: 'Banani',
      },
      { 'x-steadfast-signature': 'test_steadfast_secret_key' },
    );

    expect(webhookRes.success).toBe(true);

    const updatedOrder = await ordersRepo.getOrderById(order.id);
    expect(updatedOrder?.order_status).toBe(OrderStatus.DELIVERED);
    expect(updatedOrder?.delivered_at).toBeTruthy();
    expect(updatedOrder?.dispute_window_expires_at).toBeTruthy();

    const wallet = await walletRepo.getOrCreateWallet(seller.id);
    expect(wallet.pending_balance).toBeGreaterThan(0);
  });
});
