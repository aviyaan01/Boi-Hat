import { v4 as uuidv4 } from 'uuid';
import { ReviewsController } from './reviews.controller';
import { ReviewsRepository } from './reviews.repository';
import { PrismaService } from '../../common/prisma.service';
import { createTestPrismaService } from '../../test/test-db.helper';
import {
  BookCondition,
  BookStatus,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
} from '@boi-hat/shared-types';

describe('Reviews & Seller Ratings (Postgres via Prisma)', () => {
  let prisma: PrismaService;
  let reviewsRepo: ReviewsRepository;
  let controller: ReviewsController;

  const createdUserIds: string[] = [];
  const createdBookIds: string[] = [];
  const createdOrderIds: string[] = [];

  beforeAll(async () => {
    prisma = await createTestPrismaService();
    reviewsRepo = new ReviewsRepository(prisma);
    controller = new ReviewsController(reviewsRepo);
  }, 30000);

  afterAll(async () => {
    if (createdOrderIds.length > 0) {
      await prisma.review.deleteMany({ where: { order_id: { in: createdOrderIds } } });
      await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
    }
    if (createdBookIds.length > 0) {
      await prisma.book.deleteMany({ where: { id: { in: createdBookIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  }, 30000);

  async function seedOrderFixture(status: OrderStatus = OrderStatus.DELIVERED) {
    const suffix = uuidv4().slice(0, 8);
    const buyer = await prisma.user.create({
      data: {
        name: `Buyer ${suffix}`,
        username: `rev_buyer_${suffix}`,
        email: `rev_buyer_${suffix}@example.com`,
        role: 'buyer',
      },
    });
    const seller = await prisma.user.create({
      data: {
        name: `Seller ${suffix}`,
        username: `rev_seller_${suffix}`,
        email: `rev_seller_${suffix}@example.com`,
        role: 'seller',
      },
    });
    createdUserIds.push(buyer.id, seller.id);

    const book = await prisma.book.create({
      data: {
        seller_id: seller.id,
        title_en: `Book ${suffix}`,
        title_bn: `বই ${suffix}`,
        description: 'Test book',
        condition: BookCondition.GOOD as any,
        price: 250,
        status: BookStatus.ACTIVE as any,
      },
    });
    createdBookIds.push(book.id);

    const order = await prisma.order.create({
      data: {
        buyer_id: buyer.id,
        seller_id: seller.id,
        book_id: book.id,
        price: 250,
        delivery_fee: 60,
        total_amount: 310,
        payment_method: PaymentMethod.COD as any,
        payment_status:
          status === OrderStatus.DELIVERED ? (PaymentStatus.PAID as any) : (PaymentStatus.PENDING as any),
        order_status: status as any,
        delivery_address: 'Banani, Dhaka',
        delivered_at: status === OrderStatus.DELIVERED ? new Date() : null,
      },
    });
    createdOrderIds.push(order.id);

    return { buyer, seller, book, order };
  }

  it('should allow buyer to review a delivered order and update seller rating in Postgres', async () => {
    const { buyer, seller, order } = await seedOrderFixture(OrderStatus.DELIVERED);

    const review = await controller.createReview(
      { user: buyer },
      order.id,
      {
        rating: 5,
        comment: 'অসাধারণ সার্ভিস! বইটি হাতে পেয়েছি মাত্র ২ দিনে।',
      },
    );

    expect(review?.id).toBeDefined();
    expect(review?.rating).toBe(5);
    expect(review?.comment).toContain('অসাধারণ');

    const updatedSeller = await prisma.user.findUnique({ where: { id: seller.id } });
    expect(updatedSeller?.rating_count).toBe(1);
    expect(Number(updatedSeller?.rating_avg)).toBe(5.0);
  }, 15000);

  it('should reject review for non-delivered order or duplicate review', async () => {
    const { buyer, order } = await seedOrderFixture(OrderStatus.PENDING);

    await expect(
      controller.createReview({ user: buyer }, order.id, { rating: 4, comment: 'Nice' }),
    ).rejects.toThrow();

    await prisma.order.update({
      where: { id: order.id },
      data: { order_status: OrderStatus.DELIVERED as any, delivered_at: new Date() },
    });

    await controller.createReview({ user: buyer }, order.id, { rating: 4, comment: 'Good' });

    await expect(
      controller.createReview({ user: buyer }, order.id, { rating: 5, comment: 'Duplicate' }),
    ).rejects.toThrow();
  }, 15000);

  it('should reject invalid ratings outside 1-5', async () => {
    const { buyer, order } = await seedOrderFixture(OrderStatus.DELIVERED);

    await expect(controller.createReview({ user: buyer }, order.id, { rating: 6 })).rejects.toThrow();
    await expect(controller.createReview({ user: buyer }, order.id, { rating: 0 })).rejects.toThrow();
  }, 15000);
});
