import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';

const TX_OPTIONS = { timeout: 15000, maxWait: 10000 };

@Injectable()
export class AuthRepository {
  constructor(private readonly prisma: PrismaService) {}

  async checkAndIncrementRateLimit(
    key: string,
    maxLimit: number,
    windowSeconds: number,
    cooldownSeconds?: number,
  ): Promise<{ allowed: boolean; retryAfterSeconds?: number; remaining: number }> {
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const existing = await tx.authRateLimit.findUnique({ where: { key } });

      if (!existing || existing.expires_at <= now) {
        const expiresAt = new Date(now.getTime() + windowSeconds * 1000);
        await tx.authRateLimit.upsert({
          where: { key },
          create: {
            key,
            count: 1,
            window_start: now,
            expires_at: expiresAt,
            last_request_at: now,
          },
          update: {
            count: 1,
            window_start: now,
            expires_at: expiresAt,
            last_request_at: now,
          },
        });
        return { allowed: true, remaining: Math.max(0, maxLimit - 1) };
      }

      if (cooldownSeconds && existing.last_request_at) {
        const elapsed = (now.getTime() - existing.last_request_at.getTime()) / 1000;
        if (elapsed < cooldownSeconds) {
          return {
            allowed: false,
            retryAfterSeconds: Math.ceil(cooldownSeconds - elapsed),
            remaining: Math.max(0, maxLimit - existing.count),
          };
        }
      }

      if (existing.count >= maxLimit) {
        const retryAfter = Math.max(
          1,
          Math.ceil((existing.expires_at.getTime() - now.getTime()) / 1000),
        );
        return {
          allowed: false,
          retryAfterSeconds: retryAfter,
          remaining: 0,
        };
      }

      const updated = await tx.authRateLimit.update({
        where: { key },
        data: {
          count: { increment: 1 },
          last_request_at: now,
        },
      });

      return {
        allowed: true,
        remaining: Math.max(0, maxLimit - updated.count),
      };
    }, TX_OPTIONS);
  }

  async decrementRateLimit(key: string) {
    const existing = await this.prisma.authRateLimit.findUnique({ where: { key } });
    if (!existing) return;
    if (existing.count <= 1) {
      await this.prisma.authRateLimit.delete({ where: { key } }).catch(() => {});
    } else {
      await this.prisma.authRateLimit
        .update({ where: { key }, data: { count: { decrement: 1 } } })
        .catch(() => {});
    }
  }

  async createEmailVerification(data: {
    email: string;
    code_hash: string;
    purpose: 'signup' | 'login';
    pending_payload?: any;
    expires_at: Date;
  }) {
    const lowerEmail = data.email.trim().toLowerCase();

    return this.prisma.$transaction(async (tx) => {
      // Invalidate any prior unconsumed codes for same email + purpose
      await tx.emailVerification.updateMany({
        where: {
          email: lowerEmail,
          purpose: data.purpose,
          consumed_at: null,
        },
        data: { consumed_at: new Date() },
      });

      return tx.emailVerification.create({
        data: {
          email: lowerEmail,
          code_hash: data.code_hash,
          purpose: data.purpose,
          pending_payload: data.pending_payload ?? undefined,
          expires_at: data.expires_at,
          attempts: 0,
        },
      });
    }, TX_OPTIONS);
  }

  async findActiveVerification(email: string, purpose: 'signup' | 'login') {
    const lowerEmail = email.trim().toLowerCase();
    return this.prisma.emailVerification.findFirst({
      where: {
        email: lowerEmail,
        purpose,
        consumed_at: null,
      },
      orderBy: { created_at: 'desc' },
    });
  }

  async incrementVerificationAttempts(id: string) {
    return this.prisma.emailVerification.update({
      where: { id },
      data: { attempts: { increment: 1 } },
    });
  }

  async consumeVerification(id: string) {
    return this.prisma.emailVerification.update({
      where: { id },
      data: { consumed_at: new Date() },
    });
  }

  async deleteVerificationById(id: string) {
    await this.prisma.emailVerification.delete({ where: { id } }).catch(() => {});
  }
}
