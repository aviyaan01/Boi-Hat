import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { BookCondition, BookLanguage, BookStatus, WeightBucket } from '@boi-hat/shared-types';

const TX_OPTIONS = { timeout: 20000, maxWait: 10000 };

@Injectable()
export class MerchantsRepository {
  constructor(private readonly prisma: PrismaService) {}

  private formatShop(s: any, totalListings?: number) {
    return {
      ...s,
      subscription_expires_at:
        s.subscription_expires_at instanceof Date
          ? s.subscription_expires_at.toISOString()
          : s.subscription_expires_at,
      created_at: s.created_at instanceof Date ? s.created_at.toISOString() : s.created_at,
      updated_at: s.updated_at instanceof Date ? s.updated_at.toISOString() : s.updated_at,
      total_listings: totalListings ?? s._count?.books ?? 0,
    };
  }

  async getAllShops() {
    const shops = await this.prisma.shop.findMany({
      include: { _count: { select: { books: true } } },
      orderBy: { created_at: 'desc' },
    });
    return shops.map((s) => this.formatShop(s));
  }

  async getShopById(shopIdOrSlug: string) {
    const shop = await this.prisma.shop.findFirst({
      where: {
        OR: [{ id: shopIdOrSlug }, { slug: shopIdOrSlug }],
      },
      include: { _count: { select: { books: true } } },
    });
    return shop ? this.formatShop(shop) : null;
  }

  async getShopByUserId(userId: string) {
    const shop = await this.prisma.shop.findUnique({
      where: { user_id: userId },
      include: { _count: { select: { books: true } } },
    });
    return shop ? this.formatShop(shop) : null;
  }

  async createOrUpdateShopForUser(userId: string, data: any) {
    const existing = await this.prisma.shop.findUnique({ where: { user_id: userId } });

    if (!existing) {
      const baseSlug = (data.name || 'shop')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 24) || 'shop';
      const uniqueSlug = `${baseSlug}-${Date.now().toString().slice(-6)}`;

      const created = await this.prisma.shop.create({
        data: {
          user_id: userId,
          name: data.name || 'আমার বই বিতান',
          logo_url: data.logo_url || null,
          cover_url: data.cover_url || null,
          trade_license_number: data.trade_license_number || 'PENDING',
          trade_license_doc_url: data.trade_license_doc_url || null,
          address: data.address || 'নীলক্ষেত ইসলামিয়া মার্কেট, ঢাকা',
          map_lat: data.map_lat ?? 23.7334,
          map_lng: data.map_lng ?? 90.3854,
          contact_phone: data.contact_phone || '01700000000',
          is_verified: true,
          slug: uniqueSlug,
          subscription_plan: 'merchant_standard',
        },
        include: { _count: { select: { books: true } } },
      });
      return this.formatShop(created);
    }

    const patch: Record<string, any> = {};
    const allowedFields = [
      'name',
      'logo_url',
      'cover_url',
      'trade_license_number',
      'trade_license_doc_url',
      'address',
      'map_lat',
      'map_lng',
      'contact_phone',
    ];
    for (const key of allowedFields) {
      if (data[key] !== undefined) patch[key] = data[key];
    }

    const updated = await this.prisma.shop.update({
      where: { id: existing.id },
      data: patch,
      include: { _count: { select: { books: true } } },
    });
    return this.formatShop(updated);
  }

  async updateShop(shopId: string, data: Partial<any>) {
    const existing = await this.prisma.shop.findUnique({ where: { id: shopId } });
    if (!existing) throw new NotFoundException('দোকান বা শপ পাওয়া যায়নি');

    const updated = await this.prisma.shop.update({
      where: { id: shopId },
      data,
      include: { _count: { select: { books: true } } },
    });
    return this.formatShop(updated);
  }

  async getBooksByShopId(shopId: string) {
    const books = await this.prisma.book.findMany({
      where: { shop_id: shopId, status: BookStatus.ACTIVE as any },
      include: {
        author: true,
        publisher: true,
        images: { orderBy: { sort_order: 'asc' } },
        categories: { include: { category: true } },
      },
      orderBy: { created_at: 'desc' },
    });
    return books.map((b) => ({
      ...b,
      images: b.images || [],
      categories: (b.categories || []).map((bc) => bc.category),
      created_at: b.created_at.toISOString(),
      updated_at: b.updated_at.toISOString(),
    }));
  }

  async bulkCreateBooks(
    sellerId: string,
    shopId: string | null,
    items: Array<{
      isbn?: string;
      title_bn: string;
      title_en?: string;
      author: string;
      category: string;
      condition: BookCondition;
      price: number;
      original_price?: number;
      stock_count?: number;
      description?: string;
      shelf_location?: string;
    }>,
  ) {
    const createdBookIds = await this.prisma.$transaction(async (tx) => {
      const ids: string[] = [];

      for (const item of items) {
        const authorName = (item.author || 'Unknown Author').trim();
        let author = await tx.author.findFirst({
          where: {
            OR: [
              { name_en: { equals: authorName, mode: 'insensitive' } },
              { name_bn: { equals: authorName, mode: 'insensitive' } },
            ],
          },
        });
        if (!author) {
          author = await tx.author.create({
            data: {
              name_en: authorName,
              name_bn: authorName,
              aliases: [authorName],
              photo_url: 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=400&q=80',
            },
          });
        }

        const catName = (item.category || 'General').trim();
        const catSlug =
          catName
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') || `cat-${Date.now()}`;

        let category = await tx.category.findFirst({
          where: {
            OR: [
              { slug: catSlug },
              { name_en: { equals: catName, mode: 'insensitive' } },
              { name_bn: { equals: catName, mode: 'insensitive' } },
            ],
          },
        });
        if (!category) {
          category = await tx.category.create({
            data: {
              name_en: catName,
              name_bn: catName,
              slug: `${catSlug}-${Math.floor(100 + Math.random() * 900)}`,
              level: 1,
              icon_url: 'book-open',
            },
          });
        }

        const book = await tx.book.create({
          data: {
            seller_id: sellerId,
            shop_id: shopId || null,
            title_en: item.title_en || item.title_bn,
            title_bn: item.title_bn,
            author_id: author.id,
            description:
              item.description ||
              `ISBN: ${item.isbn || 'N/A'}. অবস্থা: ${item.condition}. তাক/লোকেশন: ${item.shelf_location || 'সাধারণ তাক'}`,
            condition: (item.condition || BookCondition.GOOD) as any,
            language: BookLanguage.BN as any,
            price: Math.round(Number(item.price)),
            original_price: item.original_price ? Math.round(Number(item.original_price)) : null,
            stock_count: item.stock_count || 1,
            status: BookStatus.ACTIVE as any,
            weight_bucket: WeightBucket.UNDER_300G as any,
            images: {
              create: {
                url: 'https://images.unsplash.com/photo-1544947950-fa07a98d237f?w=600&q=80',
                sort_order: 0,
                is_primary: true,
              },
            },
            categories: {
              create: {
                category_id: category.id,
              },
            },
          },
        });

        ids.push(book.id);
      }

      return ids;
    }, TX_OPTIONS);

    return {
      imported_count: createdBookIds.length,
      book_ids: createdBookIds,
    };
  }
}
