import { Injectable, ConflictException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { BookStatus, Role } from '@boi-hat/shared-types';

@Injectable()
export class UsersRepository {
  constructor(private readonly prisma: PrismaService) {}

  private formatUser(u: any) {
    if (!u) return null;
    return {
      ...u,
      rating_avg: u.rating_avg !== undefined && u.rating_avg !== null ? Number(u.rating_avg) : 0,
      email_verified_at:
        u.email_verified_at instanceof Date
          ? u.email_verified_at.toISOString()
          : u.email_verified_at,
      created_at: u.created_at instanceof Date ? u.created_at.toISOString() : u.created_at,
      updated_at: u.updated_at instanceof Date ? u.updated_at.toISOString() : u.updated_at,
    };
  }

  async getUserById(id: string) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    return this.formatUser(user);
  }

  async getUserByEmail(email: string) {
    if (!email) return null;
    const normalized = email.trim().toLowerCase();
    const user = await this.prisma.user.findFirst({
      where: { email: { equals: normalized, mode: 'insensitive' } },
    });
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

  async getUserByIdentifier(identifier: string) {
    if (!identifier) return null;
    const clean = identifier.trim().toLowerCase();
    if (clean.includes('@')) {
      return this.getUserByEmail(clean);
    }
    return this.getUserByUsername(clean);
  }

  async isEmailTaken(email: string): Promise<boolean> {
    const u = await this.getUserByEmail(email);
    return Boolean(u);
  }

  async isUsernameTaken(username: string): Promise<boolean> {
    const u = await this.getUserByUsername(username);
    return Boolean(u);
  }

  async createUserFromVerification(data: {
    name: string;
    username: string;
    email: string;
    phone?: string;
    role?: Role;
  }) {
    const lowerEmail = data.email.trim().toLowerCase();
    const lowerUsername = data.username.trim().toLowerCase();

    try {
      const created = await this.prisma.user.create({
        data: {
          name: data.name.trim(),
          username: lowerUsername,
          email: lowerEmail,
          phone: data.phone || null,
          role: ((data.role || Role.BUYER) as any),
          email_verified_at: new Date(),
          status: 'active',
          is_banned: false,
          token_version: 1,
        },
      });
      return this.formatUser(created);
    } catch (err: any) {
      if (err?.code === 'P2002') {
        const target = String(err?.meta?.target || '');
        if (target.includes('email')) {
          throw new ConflictException('এই ইমেইলটি দিয়ে ইতিমধ্যে অ্যাকাউন্ট রয়েছে।');
        }
        if (target.includes('username')) {
          throw new ConflictException('এই ইউজারনেমটি ইতিমধ্যে ব্যবহৃত হয়েছে।');
        }
        throw new ConflictException('অ্যাকাউন্ট তথ্যটি ইতিমধ্যে ব্যবহৃত হয়েছে।');
      }
      throw err;
    }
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
