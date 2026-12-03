import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  CourierProvider,
  WeightBucket,
  DeliveryFeeEstimate,
} from '@boi-hat/shared-types';

const TX_OPTIONS = { timeout: 15000, maxWait: 10000 };

export function calculateDeliveryFee(
  city: string = 'Dhaka',
  weightBucket: WeightBucket = WeightBucket.UNDER_300G,
  provider: CourierProvider = CourierProvider.PATHAO,
): DeliveryFeeEstimate {
  const normalizedCity = (city || 'Dhaka').toLowerCase();
  const isDhaka = normalizedCity.includes('dhaka') || normalizedCity.includes('ঢাকা');

  const baseDhaka = Number(process.env.DELIVERY_FEE_DHAKA || 60);
  const baseOutside = Number(process.env.DELIVERY_FEE_OUTSIDE_DHAKA || 120);
  const mediumDhaka = Number(process.env.DELIVERY_FEE_WEIGHT_300G_1KG_DHAKA || 10);
  const mediumOutside = Number(process.env.DELIVERY_FEE_WEIGHT_300G_1KG_OUTSIDE || 20);
  const heavyDhaka = Number(process.env.DELIVERY_FEE_WEIGHT_OVER_1KG_DHAKA || 30);
  const heavyOutside = Number(process.env.DELIVERY_FEE_WEIGHT_OVER_1KG_OUTSIDE || 40);

  let fee = isDhaka ? baseDhaka : baseOutside;
  if (weightBucket === WeightBucket.BETWEEN_300G_1KG) {
    fee += isDhaka ? mediumDhaka : mediumOutside;
  } else if (weightBucket === WeightBucket.OVER_1KG) {
    fee += isDhaka ? heavyDhaka : heavyOutside;
  }

  return {
    provider,
    inside_dhaka: isDhaka,
    delivery_fee: fee,
    estimated_delivery_hours: isDhaka ? 24 : 72,
  };
}

const ORDER_INCLUDE = {
  book: {
    include: {
      author: true,
      publisher: true,
      images: { orderBy: { sort_order: 'asc' as const } },
      categories: { include: { category: true } },
    },
  },
  buyer: {
    select: { id: true, name: true, username: true, phone: true },
  },
  seller: {
    select: { id: true, name: true, username: true, phone: true },
  },
  reviews: { take: 1 },
} as const;

@Injectable()
export class OrdersRepository {
  constructor(private readonly prisma: PrismaService) {}

  calculateDeliveryFee(
    city: string = 'Dhaka',
    weightBucket: WeightBucket = WeightBucket.UNDER_300G,
    provider: CourierProvider = CourierProvider.PATHAO,
  ): DeliveryFeeEstimate {
    return calculateDeliveryFee(city, weightBucket, provider);
  }

  private formatOrder(order: any) {
    const book = order.book
      ? {
          ...order.book,
          images: order.book.images || [],
          categories: (order.book.categories || []).map((bc: any) => bc.category),
          created_at:
            order.book.created_at instanceof Date
              ? order.book.created_at.toISOString()
              : order.book.created_at,
          updated_at:
            order.book.updated_at instanceof Date
              ? order.book.updated_at.toISOString()
              : order.book.updated_at,
        }
      : null;

    return {
      id: order.id,
      buyer_id: order.buyer_id,
      seller_id: order.seller_id,
      book_id: order.book_id,
      price: order.price,
      delivery_fee: order.delivery_fee,
      platform_fee: order.platform_fee,
      total_amount: order.total_amount,
      payment_method: order.payment_method,
      payment_status: order.payment_status,
      order_status: order.order_status,
      delivery_address: order.delivery_address,
      courier_provider: order.courier_provider,
      courier_tracking_id: order.courier_tracking_id,
      delivered_at:
        order.delivered_at instanceof Date
          ? order.delivered_at.toISOString()
          : order.delivered_at,
      buyer_confirmed_at:
        order.buyer_confirmed_at instanceof Date
          ? order.buyer_confirmed_at.toISOString()
          : order.buyer_confirmed_at,
      dispute_window_expires_at:
        order.dispute_window_expires_at instanceof Date
          ? order.dispute_window_expires_at.toISOString()
          : order.dispute_window_expires_at,
      escrow_credited: Boolean(order.escrow_credited),
      escrow_released: Boolean(order.escrow_released),
      created_at:
        order.created_at instanceof Date ? order.created_at.toISOString() : order.created_at,
      updated_at:
        order.updated_at instanceof Date ? order.updated_at.toISOString() : order.updated_at,
      book,
      buyer: order.buyer
        ? { id: order.buyer.id, name: order.buyer.name, phone: order.buyer.phone }
        : null,
      seller: order.seller
        ? { id: order.seller.id, name: order.seller.name, phone: order.seller.phone }
        : null,
      review: order.reviews && order.reviews.length > 0 ? order.reviews[0] : null,
    };
  }

  /**
   * Atomically reserve/decrement book stock and create an order in a single Postgres transaction.
   * Uses a conditional UPDATE on `books` so PostgreSQL row-level locking serializes concurrent
   * orders for the same book and prevents overselling.
   */
  async createOrder(data: {
    buyer_id: string;
    seller_id?: string;
    book_id: string;
    delivery_address: string;
    delivery_city?: string;
    payment_method?: PaymentMethod;
    courier_provider?: CourierProvider;
  }) {
    const created = await this.prisma.$transaction(async (tx) => {
      const book = await tx.book.findUnique({ where: { id: data.book_id } });
      if (!book) {
        throw new NotFoundException('Book not found');
      }

      if (data.buyer_id === book.seller_id) {
        throw new BadRequestException('You cannot purchase your own listed book.');
      }

      // Atomic conditional stock decrement; Postgres acquires a row lock on the book row
      const reserved = await tx.book.updateMany({
        where: {
          id: book.id,
          status: 'active',
          stock_count: { gte: 1 },
        },
        data: {
          stock_count: { decrement: 1 },
        },
      });

      if (reserved.count === 0) {
        throw new ConflictException(
          'বইটি ইতিমধ্যে বিক্রি বা রিজার্ভ হয়ে গেছে (Book is out of stock or already reserved)',
        );
      }

      // Mark SOLD if stock reached 0
      const afterDecrement = await tx.book.findUnique({
        where: { id: book.id },
        select: { stock_count: true },
      });
      if (afterDecrement && afterDecrement.stock_count <= 0) {
        await tx.book.update({
          where: { id: book.id },
          data: { status: 'sold' },
        });
      }

      const feeEstimate = calculateDeliveryFee(
        data.delivery_city || data.delivery_address || 'Dhaka',
        (book.weight_bucket as WeightBucket) || WeightBucket.UNDER_300G,
        data.courier_provider || CourierProvider.PATHAO,
      );
      const delivery_fee = feeEstimate.delivery_fee;
      const platform_fee = 0;
      const total_amount = book.price + delivery_fee + platform_fee;

      return tx.order.create({
        data: {
          buyer_id: data.buyer_id,
          seller_id: book.seller_id,
          book_id: book.id,
          price: book.price,
          delivery_fee,
          platform_fee,
          total_amount,
          payment_method: (data.payment_method || PaymentMethod.COD) as any,
          payment_status: PaymentStatus.PENDING as any,
          order_status: OrderStatus.PENDING as any,
          delivery_address: data.delivery_address,
          courier_provider: data.courier_provider || CourierProvider.PATHAO,
        },
        include: ORDER_INCLUDE,
      });
    }, TX_OPTIONS);

    return this.formatOrder(created);
  }

  async getOrderById(id: string) {
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: ORDER_INCLUDE,
    });
    if (!order) return null;
    return this.formatOrder(order);
  }

  async getOrdersForUser(userId: string) {
    const orders = await this.prisma.order.findMany({
      where: {
        OR: [{ buyer_id: userId }, { seller_id: userId }],
      },
      include: ORDER_INCLUDE,
      orderBy: { created_at: 'desc' },
    });
    return orders.map((o) => this.formatOrder(o));
  }

  /**
   * Update order status inside a Postgres transaction.
   * - Enforces terminal state guards (cancelled / delivered).
   * - Atomically restores book stock on cancellation.
   * - On verified DELIVERED (`courier_webhook` or `admin`), atomically credits the seller's
   *   pending wallet balance strictly once using `escrow_credited` CAS + `idempotency_key`.
   */
  async updateOrderStatus(
    orderId: string,
    status: OrderStatus,
    courierTrackingId?: string,
    options?: { verifiedSource?: 'courier_webhook' | 'admin' },
  ) {
    const updated = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) return null;

      const current = order.order_status as OrderStatus;
      if (current === OrderStatus.CANCELLED && status !== OrderStatus.CANCELLED) {
        throw new BadRequestException('Cannot change status of a cancelled order.');
      }
      if (
        current === OrderStatus.DELIVERED &&
        status !== OrderStatus.DELIVERED &&
        status !== OrderStatus.DISPUTED
      ) {
        throw new BadRequestException('Cannot revert a delivered order.');
      }

      const now = new Date();
      const updateData: any = {
        order_status: status as any,
      };
      if (courierTrackingId) {
        updateData.courier_tracking_id = courierTrackingId;
      }

      // Restore book stock & availability atomically on first transition to CANCELLED
      if (status === OrderStatus.CANCELLED && current !== OrderStatus.CANCELLED) {
        const cancelClaim = await tx.order.updateMany({
          where: { id: orderId, order_status: { not: 'cancelled' } },
          data: updateData,
        });
        if (cancelClaim.count === 1) {
          await tx.book.updateMany({
            where: { id: order.book_id },
            data: { stock_count: { increment: 1 } },
          });
          await tx.book.updateMany({
            where: { id: order.book_id, status: 'sold' },
            data: { status: 'active' },
          });
        }
        return tx.order.findUnique({ where: { id: orderId }, include: ORDER_INCLUDE });
      }

      if (status === OrderStatus.DELIVERED) {
        if (!order.delivered_at) {
          updateData.delivered_at = now;
          updateData.dispute_window_expires_at = new Date(now.getTime() + 48 * 3600 * 1000);
        }
        if (order.payment_method === PaymentMethod.COD) {
          updateData.payment_status = PaymentStatus.PAID as any;
        }

        // Escrow credit ONLY on verified DELIVERED event, strictly once (CAS + idempotency_key)
        const isVerifiedDelivery =
          options?.verifiedSource === 'courier_webhook' || options?.verifiedSource === 'admin';

        if (isVerifiedDelivery) {
          const creditClaim = await tx.order.updateMany({
            where: { id: orderId, escrow_credited: false },
            data: { ...updateData, escrow_credited: true },
          });

          if (creditClaim.count === 1) {
            const earning = order.price - (order.platform_fee || 0);
            const wallet = await tx.sellerWallet.upsert({
              where: { user_id: order.seller_id },
              create: {
                user_id: order.seller_id,
                available_balance: 0,
                pending_balance: earning,
              },
              update: {
                pending_balance: { increment: earning },
              },
            });

            await tx.walletTransaction.create({
              data: {
                wallet_id: wallet.id,
                amount: earning,
                type: 'credit_pending',
                reference_id: order.id,
                idempotency_key: `escrow_credit:${order.id}`,
                description: `অর্ডার #${order.id.slice(0, 8)} ডেলিভারি সম্পন্ন (৪৮ ঘণ্টা বায়ার প্রোটেকশন চালু)`,
              },
            });
          } else {
            await tx.order.update({ where: { id: orderId }, data: updateData });
          }

          return tx.order.findUnique({ where: { id: orderId }, include: ORDER_INCLUDE });
        }
      }

      return tx.order.update({
        where: { id: orderId },
        data: updateData,
        include: ORDER_INCLUDE,
      });
    }, TX_OPTIONS);

    return updated ? this.formatOrder(updated) : null;
  }

  async updateOrder(
    orderId: string,
    data: {
      buyer_confirmed_at?: Date | string | null;
      courier_provider?: string | null;
      courier_tracking_id?: string | null;
      order_status?: OrderStatus;
      dispute_window_expires_at?: Date | string | null;
    },
  ) {
    const existing = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!existing) return null;

    const patch: any = {};
    if (data.buyer_confirmed_at !== undefined) {
      patch.buyer_confirmed_at = data.buyer_confirmed_at
        ? new Date(data.buyer_confirmed_at)
        : null;
    }
    if (data.courier_provider !== undefined) {
      patch.courier_provider = data.courier_provider;
    }
    if (data.courier_tracking_id !== undefined) {
      patch.courier_tracking_id = data.courier_tracking_id;
    }
    if (data.order_status !== undefined) {
      patch.order_status = data.order_status as any;
    }
    if (data.dispute_window_expires_at !== undefined) {
      patch.dispute_window_expires_at = data.dispute_window_expires_at
        ? new Date(data.dispute_window_expires_at)
        : null;
    }

    const updated = await this.prisma.order.update({
      where: { id: orderId },
      data: patch,
      include: ORDER_INCLUDE,
    });
    return this.formatOrder(updated);
  }

  async raiseDispute(
    orderId: string,
    raisedBy: string,
    reason: string,
    evidence: string[] = [],
  ) {
    const result = await this.prisma.$transaction(async (tx) => {
      const existingOpen = await tx.dispute.findFirst({
        where: { order_id: orderId, status: 'open' },
      });
      if (existingOpen) {
        throw new BadRequestException('An open dispute already exists for this order.');
      }

      const dispute = await tx.dispute.create({
        data: {
          order_id: orderId,
          raised_by: raisedBy,
          reason,
          evidence: Array.isArray(evidence) ? evidence : [],
          status: 'open',
        },
      });
      const order = await tx.order.update({
        where: { id: orderId },
        data: { order_status: OrderStatus.DISPUTED as any },
        include: ORDER_INCLUDE,
      });
      return { dispute, order };
    }, TX_OPTIONS);

    return {
      dispute: {
        ...result.dispute,
        created_at: result.dispute.created_at.toISOString(),
        updated_at: result.dispute.updated_at.toISOString(),
      },
      order: this.formatOrder(result.order),
    };
  }

  async getDisputes(status?: string) {
    const disputes = await this.prisma.dispute.findMany({
      where: status ? { status: status as any } : undefined,
      include: {
        order: { select: { id: true, buyer_id: true, seller_id: true, price: true, total_amount: true, order_status: true, payment_status: true } },
        raiser: { select: { id: true, name: true, username: true } },
      },
      orderBy: { created_at: 'desc' },
    });
    return disputes.map((d) => ({
      ...d,
      created_at: d.created_at.toISOString(),
      updated_at: d.updated_at.toISOString(),
    }));
  }

  /**
   * Resolve an open dispute inside a single Postgres transaction.
   * - `refund_buyer`: marks dispute `resolved_buyer`, order `cancelled` + `refunded`,
   *   locks `escrow_released = true`, deducts held pending escrow from seller wallet.
   * - `release_to_seller`: marks dispute `resolved_seller`, order `delivered` + `escrow_released = true`,
   *   moves held pending escrow to seller's `available_balance`.
   */
  async resolveDispute(
    disputeId: string,
    adminId: string,
    resolution: 'refund_buyer' | 'release_to_seller',
    resolutionNotes?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const dispute = await tx.dispute.findUnique({
        where: { id: disputeId },
        include: { order: true },
      });
      if (!dispute) {
        throw new NotFoundException('Dispute not found');
      }

      const nextStatus = resolution === 'refund_buyer' ? 'resolved_buyer' : 'resolved_seller';
      const claimed = await tx.dispute.updateMany({
        where: { id: disputeId, status: 'open' },
        data: {
          status: nextStatus as any,
          admin_id: adminId,
          resolution_notes: resolutionNotes || null,
        },
      });
      if (claimed.count === 0) {
        throw new BadRequestException('Dispute has already been resolved.');
      }

      const order = dispute.order;
      const earning = order.price - (order.platform_fee || 0);

      if (resolution === 'refund_buyer') {
        await tx.order.update({
          where: { id: order.id },
          data: {
            order_status: OrderStatus.CANCELLED as any,
            payment_status: PaymentStatus.REFUNDED as any,
            escrow_released: true,
          },
        });

        if (order.escrow_credited && !order.escrow_released) {
          const wallet = await tx.sellerWallet.findUnique({
            where: { user_id: order.seller_id },
          });
          if (wallet) {
            const newPending = Math.max(0, wallet.pending_balance - earning);
            await tx.sellerWallet.update({
              where: { id: wallet.id },
              data: { pending_balance: newPending },
            });
            await tx.walletTransaction.create({
              data: {
                wallet_id: wallet.id,
                amount: earning,
                type: 'dispute_refund_debit',
                reference_id: order.id,
                idempotency_key: `dispute_refund:${disputeId}`,
                description: `ডিসপিউট #${disputeId.slice(0, 8)} ক্রেতার পক্ষে নিষ্পত্তি - হোল্ডকৃত অর্থ রিফান্ড করা হয়েছে`,
              },
            });
          }
        }
      } else {
        await tx.order.update({
          where: { id: order.id },
          data: {
            order_status: OrderStatus.DELIVERED as any,
            escrow_released: true,
          },
        });

        if (order.escrow_credited && !order.escrow_released) {
          const wallet = await tx.sellerWallet.upsert({
            where: { user_id: order.seller_id },
            create: {
              user_id: order.seller_id,
              available_balance: earning,
              pending_balance: 0,
            },
            update: {
              available_balance: { increment: earning },
            },
          });
          const newPending = Math.max(0, wallet.pending_balance - earning);
          await tx.sellerWallet.update({
            where: { id: wallet.id },
            data: { pending_balance: newPending },
          });
          await tx.walletTransaction.create({
            data: {
              wallet_id: wallet.id,
              amount: earning,
              type: 'credit_available',
              reference_id: order.id,
              idempotency_key: `dispute_release:${disputeId}`,
              description: `ডিসপিউট #${disputeId.slice(0, 8)} বিক্রেতার পক্ষে নিষ্পত্তি - অর্থ ব্যালেন্সে যুক্ত হয়েছে`,
            },
          });
        }
      }

      const resolvedDispute = await tx.dispute.findUnique({ where: { id: disputeId } });
      const resolvedOrder = await tx.order.findUnique({
        where: { id: order.id },
        include: ORDER_INCLUDE,
      });

      return {
        dispute: {
          ...resolvedDispute!,
          created_at: resolvedDispute!.created_at.toISOString(),
          updated_at: resolvedDispute!.updated_at.toISOString(),
        },
        order: this.formatOrder(resolvedOrder!),
      };
    }, TX_OPTIONS);
  }
}
