import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { OrderStatus } from '@boi-hat/shared-types';

const REVIEW_INCLUDE = {
  reviewer: {
    select: {
      id: true,
      name: true,
      avatar_url: true,
    },
  },
  order: {
    include: {
      book: {
        select: {
          id: true,
          title_en: true,
          title_bn: true,
        },
      },
    },
  },
} as const;

function formatReview(review: any) {
  if (!review) return null;
  return {
    id: review.id,
    order_id: review.order_id,
    reviewer_id: review.reviewer_id,
    reviewee_id: review.reviewee_id,
    rating: review.rating,
    comment: review.comment,
    created_at: review.created_at,
    reviewer: review.reviewer || null,
    book: review.order?.book || null,
  };
}

@Injectable()
export class ReviewsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async createReview(buyerId: string, orderId: string, rating: number, comment?: string) {
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      throw new BadRequestException('রেটিং ১ থেকে ৫ এর মধ্যে হতে হবে');
    }

    return this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) {
        throw new NotFoundException('অর্ডারটি পাওয়া যায়নি');
      }
      if (order.buyer_id !== buyerId) {
        throw new BadRequestException('শুধুমাত্র ক্রেতা রিভিউ প্রদান করতে পারবেন');
      }
      if (order.order_status !== OrderStatus.DELIVERED) {
        throw new BadRequestException('শুধুমাত্র ডেলিভারি সম্পন্ন অর্ডারে রিভিউ দেওয়া যাবে');
      }

      const existing = await tx.review.findFirst({
        where: { order_id: orderId, reviewer_id: buyerId },
      });
      if (existing) {
        throw new BadRequestException('এই অর্ডারের জন্য ইতিমধ্যে রিভিউ প্রদান করা হয়েছে');
      }

      const created = await tx.review.create({
        data: {
          order_id: orderId,
          reviewer_id: buyerId,
          reviewee_id: order.seller_id,
          rating,
          comment: comment || null,
        },
        include: REVIEW_INCLUDE,
      });

      // Atomically recalculate seller's rating_avg and rating_count
      const agg = await tx.review.aggregate({
        where: { reviewee_id: order.seller_id },
        _avg: { rating: true },
        _count: { rating: true },
      });

      const avg = agg._avg.rating ? Math.round(agg._avg.rating * 10) / 10 : 0;
      const count = agg._count.rating || 0;

      await tx.user.update({
        where: { id: order.seller_id },
        data: {
          rating_avg: avg,
          rating_count: count,
        },
      });

      return formatReview(created);
    }, { timeout: 15000, maxWait: 10000 });
  }

  async getReviewsForUser(userId: string) {
    const rows = await this.prisma.review.findMany({
      where: { reviewee_id: userId },
      include: REVIEW_INCLUDE,
      orderBy: { created_at: 'desc' },
    });
    return rows.map((r) => formatReview(r));
  }

  async getReviewForOrder(orderId: string) {
    const row = await this.prisma.review.findFirst({
      where: { order_id: orderId },
      include: REVIEW_INCLUDE,
    });
    return formatReview(row);
  }
}
