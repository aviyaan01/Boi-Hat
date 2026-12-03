import { v4 as uuidv4 } from 'uuid';
import { PrismaService } from '../../common/prisma.service';
import { createTestPrismaService } from '../../test/test-db.helper';
import { OrdersRepository } from './orders.repository';
import {
  BookCondition,
  BookStatus,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
} from '@boi-hat/shared-types';

describe('Order Processing & Buyer Protection Logic', () => {
  let prisma: PrismaService;
  let ordersRepo: OrdersRepository;
  let sellerId: string;
  let buyerId: string;
  const createdBookIds: string[] = [];

  async function createBook(price = 300) {
    const id = `b-ord-${uuidv4()}`;
    const book = await prisma.book.create({
      data: {
        id,
        seller_id: sellerId,
        title_en: 'Order Test Book',
        title_bn: 'à¦…à¦°à§à¦¡à¦¾à¦° à¦Ÿà§‡à¦¸à§à¦Ÿ à¦¬à¦‡',
        description: 'Test book for order processing',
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
    ordersRepo = new OrdersRepository(prisma);

    const suffix = uuidv4().slice(0, 8);
    sellerId = `u-ord-seller-${suffix}`;
    buyerId = `u-ord-buyer-${suffix}`;

    await prisma.user.createMany({
      data: [
        { id: sellerId, username: `${sellerId}@test.local`, name: 'Order Seller', role: 'seller' },
        { id: buyerId, username: `${buyerId}@test.local`, name: 'Order Buyer', role: 'buyer' },
      ],
    });
  }, 30000);

  afterAll(async () => {
    if (createdBookIds.length > 0) {
      await prisma.book.deleteMany({ where: { id: { in: createdBookIds } } }).catch(() => {});
    }
    await prisma.user.deleteMany({ where: { id: { in: [sellerId, buyerId] } } }).catch(() => {});
    await prisma.$disconnect();
  }, 30000);

  it('should calculate delivery fee from courier rate and total amount correctly on order creation', async () => {
    const book = await createBook(320);
    const expectedFee = ordersRepo.calculateDeliveryFee('Dhaka', book.weight_bucket as any).delivery_fee;

    const order = await ordersRepo.createOrder({
      buyer_id: buyerId,
      seller_id: book.seller_id,
      book_id: book.id,
      delivery_address: 'House 5, Road 2, Dhanmondi, Dhaka',
    });

    expect(order.delivery_fee).toBe(expectedFee);
    expect(order.price).toBe(book.price);
    expect(order.total_amount).toBe(book.price + expectedFee);
    expect(order.payment_method).toBe(PaymentMethod.COD);
    expect(order.order_status).toBe(OrderStatus.PENDING);
  });

  it('should set delivered_at and 48-hour dispute window upon order delivery', async () => {
    const book = await createBook(280);

    const order = await ordersRepo.createOrder({
      buyer_id: buyerId,
      seller_id: book.seller_id,
      book_id: book.id,
      delivery_address: 'Mirpur 10, Dhaka',
    });

    // Move to confirmed, then shipped, then delivered
    await ordersRepo.updateOrderStatus(order.id, OrderStatus.CONFIRMED);
    await ordersRepo.updateOrderStatus(order.id, OrderStatus.SHIPPED, 'TRACK-999');
    const delivered = await ordersRepo.updateOrderStatus(order.id, OrderStatus.DELIVERED);

    expect(delivered?.order_status).toBe(OrderStatus.DELIVERED);
    expect(delivered?.payment_status).toBe(PaymentStatus.PAID);
    expect(delivered?.delivered_at).toBeTruthy();
    expect(delivered?.dispute_window_expires_at).toBeTruthy();

    const deliveredTime = new Date(delivered!.delivered_at!).getTime();
    const expiryTime = new Date(delivered!.dispute_window_expires_at!).getTime();
    const hoursDifference = (expiryTime - deliveredTime) / (1000 * 60 * 60);

    expect(Math.round(hoursDifference)).toBe(48);
  });
});
