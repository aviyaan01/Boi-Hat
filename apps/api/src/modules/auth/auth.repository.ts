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

  async createRecoveryCodes(userId: string, codeHashes: string[]): Promise<void> {
    if (!codeHashes.length) return;
    await this.prisma.recoveryCode.createMany({
      data: codeHashes.map((code_hash) => ({
        user_id: userId,
        code_hash,
      })),
    });
  }

  async getUnusedRecoveryCodes(userId: string) {
    return this.prisma.recoveryCode.findMany({
      where: {
        user_id: userId,
        used_at: null,
      },
      orderBy: { created_at: 'asc' },
    });
  }

  async markRecoveryCodeUsed(id: string): Promise<void> {
    await this.prisma.recoveryCode.update({
      where: { id },
      data: { used_at: new Date() },
    });
  }
}
