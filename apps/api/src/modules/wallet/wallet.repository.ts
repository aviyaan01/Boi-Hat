import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { PayoutRequestDto, PayoutStatus } from '@boi-hat/shared-types';

const TX_OPTIONS = { timeout: 15000, maxWait: 10000 };

@Injectable()
export class WalletRepository {
  constructor(private readonly prisma: PrismaService) {}

  private formatTransaction(t: any) {
    return {
      id: t.id,
      wallet_id: t.wallet_id,
      amount: t.amount,
      type: t.type,
      reference_id: t.reference_id,
      idempotency_key: t.idempotency_key,
      description: t.description,
      created_at: t.created_at instanceof Date ? t.created_at.toISOString() : t.created_at,
    };
  }

  private formatPayout(p: any) {
    return {
      id: p.id,
      wallet_id: p.wallet_id,
      amount: p.amount,
      method: p.method,
      account_number: p.account_number,
      bank_name: p.bank_name,
      branch_name: p.branch_name,
      status: p.status,
      requested_at:
        p.requested_at instanceof Date ? p.requested_at.toISOString() : p.requested_at,
      processed_at:
        p.processed_at instanceof Date ? p.processed_at.toISOString() : p.processed_at,
    };
  }

  async getOrCreateWallet(userId: string) {
    const wallet = await this.prisma.sellerWallet.upsert({
      where: { user_id: userId },
      create: {
        user_id: userId,
        available_balance: 0,
        pending_balance: 0,
      },
      update: {},
    });
    return {
      ...wallet,
      updated_at:
        wallet.updated_at instanceof Date ? wallet.updated_at.toISOString() : wallet.updated_at,
    };
  }

  async getWalletSummary(userId: string) {
    const wallet = await this.getOrCreateWallet(userId);

    const [transactions, payoutRequests] = await Promise.all([
      this.prisma.walletTransaction.findMany({
        where: { wallet_id: wallet.id },
        orderBy: { created_at: 'desc' },
      }),
      this.prisma.payoutRequest.findMany({
        where: { wallet_id: wallet.id },
        orderBy: { requested_at: 'desc' },
      }),
    ]);

    const totalWithdrawn = payoutRequests
      .filter((p) => p.status === (PayoutStatus.PAID as any))
      .reduce((sum, p) => sum + p.amount, 0);

    return {
      user_id: userId,
      available_balance: wallet.available_balance,
      pending_balance: wallet.pending_balance,
      total_withdrawn: totalWithdrawn,
      currency: 'BDT',
      transactions: transactions.map((t) => this.formatTransaction(t)),
      payout_requests: payoutRequests.map((p) => this.formatPayout(p)),
    };
  }

  /**
   * Release pending escrow funds for delivered orders whose 48h dispute window has expired
   * and have no open disputes.
   * Each order is processed in its own Postgres transaction using an atomic CAS update
   * (`escrow_credited: true, escrow_released: false -> escrow_released: true`) plus a unique
   * `idempotency_key` on `WalletTransaction`, making concurrent calls strictly idempotent.
   */
  async releaseExpiredDisputes() {
    const now = new Date();

    const candidates = await this.prisma.order.findMany({
      where: {
        order_status: 'delivered',
        escrow_credited: true,
        escrow_released: false,
        dispute_window_expires_at: { lte: now },
        disputes: { none: { status: 'open' } },
      },
      select: {
        id: true,
        seller_id: true,
        price: true,
        platform_fee: true,
      },
    });

    let releasedCount = 0;
    let releasedAmount = 0;

    for (const order of candidates) {
      const released = await this.prisma.$transaction(async (tx) => {
        // Check open disputes inside the transaction
        const openDisputeCount = await tx.dispute.count({
          where: { order_id: order.id, status: 'open' },
        });
        if (openDisputeCount > 0) {
          return 0;
        }

        // Atomic CAS claim: only ONE concurrent worker can flip escrow_released from false -> true
        const claimed = await tx.order.updateMany({
          where: {
            id: order.id,
            order_status: 'delivered',
            escrow_credited: true,
            escrow_released: false,
          },
          data: {
            escrow_released: true,
          },
        });

        if (claimed.count === 0) {
          return 0;
        }

        const earning = order.price - (order.platform_fee || 0);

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

        // Decrement pending_balance without going negative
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
            idempotency_key: `escrow_release:${order.id}`,
            description: `অর্ডার #${order.id.slice(0, 8)} এর ৪৮ ঘণ্টা বায়ার প্রোটেকশন উত্তীর্ণ - অর্থ ব্যালেন্সে যুক্ত হয়েছে`,
          },
        });

        return earning;
      }, TX_OPTIONS);

      if (released > 0) {
        releasedCount++;
        releasedAmount += released;
      }
    }

    return { releasedCount, releasedAmount };
  }

  /**
   * Atomically deduct available_balance and create a PayoutRequest + WalletTransaction
   * inside a single Postgres transaction. Prevents concurrent overdrafts via conditional UPDATE.
   */
  async requestPayout(userId: string, data: PayoutRequestDto) {
    if (!Number.isFinite(data.amount) || data.amount < 100) {
      throw new BadRequestException('সর্বনিম্ন উত্তোলন পরিমাণ ১০০ টাকা');
    }

    const amount = Math.round(data.amount);

    const payout = await this.prisma.$transaction(async (tx) => {
      const wallet = await tx.sellerWallet.upsert({
        where: { user_id: userId },
        create: {
          user_id: userId,
          available_balance: 0,
          pending_balance: 0,
        },
        update: {},
      });

      // Atomic conditional deduction; Postgres row lock serializes concurrent payout requests
      const deducted = await tx.sellerWallet.updateMany({
        where: {
          id: wallet.id,
          available_balance: { gte: amount },
        },
        data: {
          available_balance: { decrement: amount },
        },
      });

      if (deducted.count === 0) {
        throw new BadRequestException('অপর্যাপ্ত উত্তোলনযোগ্য ব্যালেন্স');
      }

      const createdPayout = await tx.payoutRequest.create({
        data: {
          wallet_id: wallet.id,
          amount,
          method: data.method as any,
          account_number: data.account_number,
          bank_name: data.bank_name || null,
          branch_name: data.branch_name || null,
          status: PayoutStatus.PENDING as any,
        },
      });

      await tx.walletTransaction.create({
        data: {
          wallet_id: wallet.id,
          amount,
          type: 'withdrawal',
          reference_id: createdPayout.id,
          idempotency_key: `payout:${createdPayout.id}`,
          description: `উত্তোলন অনুরোধ (${String(data.method).toUpperCase()} - ${data.account_number})`,
        },
      });

      return createdPayout;
    }, TX_OPTIONS);

    return this.formatPayout(payout);
  }

  async getPayoutRequests(status?: string) {
    const rows = await this.prisma.payoutRequest.findMany({
      where: status ? { status: status as any } : undefined,
      include: {
        wallet: {
          select: {
            id: true,
            user_id: true,
            available_balance: true,
            user: { select: { id: true, name: true, username: true } },
          },
        },
      },
      orderBy: { requested_at: 'desc' },
    });
    return rows.map((p) => ({
      ...this.formatPayout(p),
      wallet: p.wallet,
    }));
  }

  async approvePayout(payoutId: string) {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.payoutRequest.findUnique({ where: { id: payoutId } });
      if (!existing) throw new NotFoundException('Payout request not found');

      const claimed = await tx.payoutRequest.updateMany({
        where: { id: payoutId, status: PayoutStatus.PENDING as any },
        data: { status: PayoutStatus.PROCESSING as any },
      });
      if (claimed.count === 0) {
        throw new BadRequestException('Only pending payout requests can be approved.');
      }

      const updated = await tx.payoutRequest.findUnique({ where: { id: payoutId } });
      return this.formatPayout(updated!);
    }, TX_OPTIONS);
  }

  async rejectPayout(payoutId: string) {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.payoutRequest.findUnique({ where: { id: payoutId } });
      if (!existing) throw new NotFoundException('Payout request not found');

      const claimed = await tx.payoutRequest.updateMany({
        where: {
          id: payoutId,
          status: { in: [PayoutStatus.PENDING as any, PayoutStatus.PROCESSING as any] },
        },
        data: {
          status: PayoutStatus.REJECTED as any,
          processed_at: new Date(),
        },
      });
      if (claimed.count === 0) {
        throw new BadRequestException('Payout request cannot be rejected in its current state.');
      }

      // Refund deducted amount back to seller's available balance atomically
      await tx.sellerWallet.update({
        where: { id: existing.wallet_id },
        data: { available_balance: { increment: existing.amount } },
      });

      await tx.walletTransaction.create({
        data: {
          wallet_id: existing.wallet_id,
          amount: existing.amount,
          type: 'payout_refund',
          reference_id: payoutId,
          idempotency_key: `payout_refund:${payoutId}`,
          description: `উত্তোলন অনুরোধ #${payoutId.slice(0, 8)} বাতিল হওয়ায় অর্থ ব্যালেন্সে ফেরত দেওয়া হয়েছে`,
        },
      });

      const updated = await tx.payoutRequest.findUnique({ where: { id: payoutId } });
      return this.formatPayout(updated!);
    }, TX_OPTIONS);
  }

  async markPayoutPaid(payoutId: string) {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.payoutRequest.findUnique({ where: { id: payoutId } });
      if (!existing) throw new NotFoundException('Payout request not found');

      const claimed = await tx.payoutRequest.updateMany({
        where: {
          id: payoutId,
          status: { in: [PayoutStatus.PENDING as any, PayoutStatus.PROCESSING as any] },
        },
        data: {
          status: PayoutStatus.PAID as any,
          processed_at: new Date(),
        },
      });
      if (claimed.count === 0) {
        throw new BadRequestException('Payout request cannot be marked paid in its current state.');
      }

      const updated = await tx.payoutRequest.findUnique({ where: { id: payoutId } });
      return this.formatPayout(updated!);
    }, TX_OPTIONS);
  }
}
