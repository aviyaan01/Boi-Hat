import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { formatHydratedBook } from '../books/books.repository';

@Injectable()
export class WishlistRepository {
  constructor(private readonly prisma: PrismaService) {}

  async getWishlist(userId: string) {
    const rows = await this.prisma.wishlist.findMany({
      where: { user_id: userId },
      orderBy: { created_at: 'desc' },
      include: {
        book: {
          include: {
            author: true,
            publisher: true,
            seller: {
              select: {
                id: true,
                name: true,
                city: true,
                area: true,
                rating_avg: true,
                rating_count: true,
                avatar_url: true,
              },
            },
            shop: {
              select: {
                id: true,
                name: true,
                slug: true,
                is_verified: true,
                logo_url: true,
              },
            },
            images: { orderBy: { sort_order: 'asc' } },
            categories: { include: { category: true } },
            rare_details: true,
            featured_ads: {
              where: { status: 'active', expires_at: { gt: new Date() } },
              orderBy: { created_at: 'desc' },
              take: 1,
            },
          },
        },
      },
    });

    return rows.map((w) => formatHydratedBook(w.book)).filter(Boolean);
  }

  async isBookWishlisted(userId: string, bookId: string): Promise<boolean> {
    const existing = await this.prisma.wishlist.findUnique({
      where: {
        user_id_book_id: {
          user_id: userId,
          book_id: bookId,
        },
      },
      select: { id: true },
    });
    return Boolean(existing);
  }

  async addToWishlist(userId: string, bookId: string) {
    return this.prisma.wishlist.upsert({
      where: {
        user_id_book_id: {
          user_id: userId,
          book_id: bookId,
        },
      },
      update: {},
      create: {
        user_id: userId,
        book_id: bookId,
      },
    });
  }

  async removeFromWishlist(userId: string, bookId: string) {
    await this.prisma.wishlist.deleteMany({
      where: {
        user_id: userId,
        book_id: bookId,
      },
    });
    return { removed: true };
  }
}
