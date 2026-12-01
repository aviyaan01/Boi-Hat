import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { AD_PACKAGES } from '../ads/ads.repository';
import {
  FeaturedPackage,
  FeaturedStatus,
  OrderStatus,
  PaymentStatus,
} from '@boi-hat/shared-types';

const TX_OPTIONS = { timeout: 15000, maxWait: 10000 };

@Injectable()
export class PaymentsRepository {
  constructor(private readonly prisma: PrismaService) {}

  private formatPayment(p: any) {
    return {
      id: p.id,
      user_id: p.user_id,
      order_id: p.order_id,
      book_id: p.book_id,
      ad_package: p.ad_package,
      provider: p.provider,
      provider_transaction_id: p.provider_transaction_id,
      amount: p.amount,
      currency: p.currency,
      status: p.status,
      raw_payload: p.raw_payload,
      created_at: p.created_at instanceof Date ? p.created_at.toISOString() : p.created_at,
      updated_at: p.updated_at instanceof Date ? p.updated_at.toISOString() : p.updated_at,
    };
  }

  async createPaymentRecord(data: {
    user_id?: string;
    order_id?: string;
    book_id?: string;
    ad_package?: FeaturedPackage;
    amount: number;
    currency?: string;
    provider: string;
    provider_transaction_id: string;
    status: string;
    raw_payload?: any;
  }) {
    const created = await this.prisma.payment.create({
      data: {
        user_id: data.user_id || null,
        order_id: data.order_id || null,
        book_id: data.book_id || null,
        ad_package: (data.ad_package as any) || null,
        amount: Math.round(data.amount),
        currency: data.currency || 'BDT',
        provider: data.provider,
        provider_transaction_id: data.provider_transaction_id,
        status: data.status,
        raw_payload: data.raw_payload ?? undefined,
      },
    });
    return this.formatPayment(created);
  }

  async getPaymentByTransactionId(tranId: string) {
    const payment = await this.prisma.payment.findUnique({
      where: { provider_transaction_id: tranId },
    });
    return payment ? this.formatPayment(payment) : null;
  }

  async getPaymentById(id: string) {
    const payment = await this.prisma.payment.findUnique({ where: { id } });
    return payment ? this.formatPayment(payment) : null;
  }

  /**
   * Idempotently update payment status inside a Postgres transaction.
   * Uses an atomic conditional UPDATE (`status: { not: 'paid' }`) so concurrent IPN/webhook
   * callbacks cannot double-process a payment, double-confirm an order, or create duplicate
   * FeaturedAd records. Already-paid records can never be downgraded.
   */
  async updatePaymentStatus(paymentId: string, status: string, rawPayload?: any) {
    const result = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.payment.findUnique({ where: { id: paymentId } });
      if (!existing) return null;

      if (existing.status === 'paid') {
        return existing;
      }

      if (status === 'paid') {
        const claimed = await tx.payment.updateMany({
          where: { id: paymentId, status: { not: 'paid' } },
          data: {
            status: 'paid',
            ...(rawPayload !== undefined ? { raw_payload: rawPayload } : {}),
          },
        });

        // Another concurrent transaction already marked this payment as paid
        if (claimed.count === 0) {
          return tx.payment.findUnique({ where: { id: paymentId } });
        }

        // 1. If payment is for an order, mark order paid & confirm if still pending
        if (existing.order_id) {
          await tx.order.updateMany({
            where: { id: existing.order_id },
            data: { payment_status: PaymentStatus.PAID as any },
          });
          await tx.order.updateMany({
            where: {
              id: existing.order_id,
              order_status: OrderStatus.PENDING as any,
            },
            data: { order_status: OrderStatus.CONFIRMED as any },
          });
        }

        // 2. If payment is for a book featured ad, activate the ad strictly once
        if (existing.book_id && existing.ad_package) {
          const book = await tx.book.findUnique({ where: { id: existing.book_id } });
          if (book) {
            const pkg = AD_PACKAGES.find((p) => p.id === (existing.ad_package as FeaturedPackage));
            const now = new Date();
            const expiresAt = new Date(
              now.getTime() + (pkg ? pkg.duration_days : 5) * 24 * 3600 * 1000,
            );
            await tx.featuredAd.create({
              data: {
                book_id: book.id,
                shop_id: book.shop_id || null,
                package_type: existing.ad_package,
                fee_paid: existing.amount,
                starts_at: now,
                expires_at: expiresAt,
                status: FeaturedStatus.ACTIVE as any,
                payment_id: existing.id,
              },
            });
            await tx.book.update({
              where: { id: book.id },
              data: { is_featured: true },
            });
          }
        }

        return tx.payment.findUnique({ where: { id: paymentId } });
      }

      // Non-paid status (failed / cancelled): never downgrade an already-paid payment
      await tx.payment.updateMany({
        where: { id: paymentId, status: { not: 'paid' } },
        data: {
          status,
          ...(rawPayload !== undefined ? { raw_payload: rawPayload } : {}),
        },
      });
      return tx.payment.findUnique({ where: { id: paymentId } });
    }, TX_OPTIONS);

    return result ? this.formatPayment(result) : null;
  }
}
