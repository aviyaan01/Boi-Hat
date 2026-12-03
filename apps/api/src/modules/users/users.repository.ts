import { Injectable, ConflictException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { BookStatus, Role } from '@boi-hat/shared-types';

@Injectable()
export class UsersRepository {
  constructor(private readonly prisma: PrismaService) {}

  private formatUser(u: any) {
    if (!u) return null;
    // Never expose password_hash or internal lockout columns in formatted user objects
    const { password_hash, failed_login_attempts, locked_until, ...safe } = u;
    return {
      ...safe,
      rating_avg: u.rating_avg !== undefined && u.rating_avg !== null ? Number(u.rating_avg) : 0,
      created_at: u.created_at instanceof Date ? u.created_at.toISOString() : u.created_at,
      updated_at: u.updated_at instanceof Date ? u.updated_at.toISOString() : u.updated_at,
    };
  }

  async getUserById(id: string) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    return this.formatUser(user);
  }

  async getUserByUsername(username: string) {
    if (!username) return null;
    const normalized = username.trim().toLowerCase();
    const user = await this.prisma.user.findFirst({
      where: { username: { equals: normalized, mode: 'insensitive' } },
    });
    return this.formatUser(user);
  }

  /**
   * Internal lookup for AuthService only (includes password_hash & lockout fields).
   * Never return this object directly to clients.
   */
  async getUserByUsernameWithSecret(username: string) {
    if (!username) return null;
    const normalized = username.trim().toLowerCase();
    return this.prisma.user.findFirst({
      where: { username: { equals: normalized, mode: 'insensitive' } },
    });
  }

  async isUsernameTaken(username: string): Promise<boolean> {
    if (!username) return false;
    const normalized = username.trim().toLowerCase();
    const existing = await this.prisma.user.findFirst({
      where: { username: { equals: normalized, mode: 'insensitive' } },
      select: { id: true },
    });
    return Boolean(existing);
  }

  async createUserWithPassword(data: {
    name: string;
    username: string;
    password_hash: string;
    phone?: string;
    role?: Role;
  }) {
    const lowerUsername = data.username.trim().toLowerCase();

    try {
      const created = await this.prisma.user.create({
        data: {
          name: data.name.trim(),
          username: lowerUsername,
          password_hash: data.password_hash,
          phone: data.phone || null,
          role: (data.role || Role.BUYER) as any,
          status: 'active',
          is_banned: false,
          token_version: 1,
          failed_login_attempts: 0,
          locked_until: null,
        },
      });
      return this.formatUser(created);
    } catch (err: any) {
      if (err?.code === 'P2002') {
        const target = String(err?.meta?.target || '');
        if (target.includes('username')) {
          throw new ConflictException(
            'এই ইউজারনেমটি ইতিমধ্যে ব্যবহৃত হয়েছে (Username already taken)',
          );
        }
        throw new ConflictException('অ্যাকাউন্ট তথ্যটি ইতিমধ্যে ব্যবহৃত হয়েছে।');
      }
      throw err;
    }
  }

  async recordFailedLogin(id: string, maxAttempts = 5, lockDurationMinutes = 15) {
    const existing = await this.prisma.user.findUnique({
      where: { id },
      select: { failed_login_attempts: true },
    });
    if (!existing) return null;

    const nextAttempts = (existing.failed_login_attempts ?? 0) + 1;
    const shouldLock = nextAttempts >= maxAttempts;
    const lockedUntil = shouldLock
      ? new Date(Date.now() + lockDurationMinutes * 60 * 1000)
      : null;

    return this.prisma.user.update({
      where: { id },
      data: {
        failed_login_attempts: nextAttempts,
        ...(lockedUntil ? { locked_until: lockedUntil } : {}),
      },
      select: {
        failed_login_attempts: true,
        locked_until: true,
      },
    });
  }

  async resetFailedLogins(id: string) {
    await this.prisma.user
      .update({
        where: { id },
        data: {
          failed_login_attempts: 0,
          locked_until: null,
        },
      })
      .catch(() => {});
  }

  async updatePasswordAndRevokeSessions(id: string, passwordHash: string) {
    const existing = await this.prisma.user.findUnique({ where: { id } });
    if (!existing) return null;

    const updated = await this.prisma.user.update({
      where: { id },
      data: {
        password_hash: passwordHash,
        failed_login_attempts: 0,
        locked_until: null,
        token_version: { increment: 1 },
      },
    });
    return this.formatUser(updated);
  }

  async updateUser(id: string, data: Record<string, any>) {
    const existing = await this.prisma.user.findUnique({ where: { id } });
    if (!existing) return null;

    const updated = await this.prisma.user.update({
      where: { id },
      data,
    });
    return this.formatUser(updated);
  }

  async incrementTokenVersion(id: string) {
    const existing = await this.prisma.user.findUnique({ where: { id } });
    if (!existing) return null;

    const updated = await this.prisma.user.update({
      where: { id },
      data: { token_version: { increment: 1 } },
    });
    return this.formatUser(updated);
  }

  async getPublicSellerProfile(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: {
        shop: true,
        books: {
          where: { status: BookStatus.ACTIVE as any },
          include: {
            author: true,
            publisher: true,
            images: { orderBy: { sort_order: 'asc' } },
            categories: { include: { category: true } },
          },
          orderBy: { created_at: 'desc' },
        },
      },
    });
    if (!user) return null;

    return {
      id: user.id,
      name: user.name,
      username: user.username,
      role: user.role,
      avatar_url: user.avatar_url,
      city: user.city,
      area: user.area,
      rating_avg: Number(user.rating_avg),
      rating_count: user.rating_count,
      created_at: user.created_at.toISOString(),
      shop: user.shop
        ? {
            ...user.shop,
            created_at: user.shop.created_at.toISOString(),
            updated_at: user.shop.updated_at.toISOString(),
          }
        : null,
      listings: user.books.map((b) => ({
        ...b,
        images: b.images || [],
        categories: (b.categories || []).map((bc) => bc.category),
        created_at: b.created_at.toISOString(),
        updated_at: b.updated_at.toISOString(),
      })),
    };
  }
}
