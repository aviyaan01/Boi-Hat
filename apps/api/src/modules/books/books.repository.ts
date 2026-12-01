import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import {
  BookCondition,
  BookFilterQuery,
  BookLanguage,
  BookStatus,
  WeightBucket,
} from '@boi-hat/shared-types';

const BOOK_INCLUDE = {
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
  images: {
    orderBy: { sort_order: 'asc' as const },
  },
  categories: {
    include: { category: true },
  },
  rare_details: true,
  featured_ads: {
    where: {
      status: 'active' as const,
      expires_at: { gt: new Date() },
    },
    orderBy: { created_at: 'desc' as const },
    take: 1,
  },
} satisfies Prisma.BookInclude;

export type HydratedBookRecord = Prisma.BookGetPayload<{ include: typeof BOOK_INCLUDE }>;

export function formatHydratedBook(book: HydratedBookRecord | null) {
  if (!book) return null;
  const activeAd = book.featured_ads?.[0] ?? null;
  return {
    id: book.id,
    seller_id: book.seller_id,
    shop_id: book.shop_id,
    title_en: book.title_en,
    title_bn: book.title_bn,
    author_id: book.author_id,
    publisher_id: book.publisher_id,
    description: book.description,
    condition: book.condition,
    language: book.language,
    price: book.price,
    original_price: book.original_price,
    edition: book.edition,
    publication_year: book.publication_year,
    is_rare: book.is_rare,
    is_featured: Boolean(activeAd) || book.is_featured,
    featured_package: activeAd ? activeAd.package_type : null,
    stock_count: book.stock_count,
    status: book.status,
    view_count: book.view_count,
    weight_bucket: book.weight_bucket,
    created_at: book.created_at,
    updated_at: book.updated_at,
    author: book.author || null,
    publisher: book.publisher || null,
    seller: book.seller
      ? {
          ...book.seller,
          rating_avg: Number(book.seller.rating_avg),
        }
      : null,
    shop: book.shop || null,
    images: book.images || [],
    categories: (book.categories || []).map((bc) => bc.category),
    rare_details: book.rare_details || null,
  };
}

@Injectable()
export class BooksRepository {
  constructor(private readonly prisma: PrismaService) {}

  async getBooks(query: BookFilterQuery & Record<string, any>) {
    const page = Number(query?.page) || 1;
    const limit = Math.min(Number(query?.limit) || 20, 100);
    const skip = (page - 1) * limit;

    const where: Prisma.BookWhereInput = {
      status: (query?.status as any) || 'active',
    };

    if (query?.q && query.q.trim()) {
      const q = query.q.trim();
      where.OR = [
        { title_en: { contains: q, mode: 'insensitive' } },
        { title_bn: { contains: q, mode: 'insensitive' } },
        { description: { contains: q, mode: 'insensitive' } },
        { author: { name_en: { contains: q, mode: 'insensitive' } } },
        { author: { name_bn: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const catFilter = query?.category || query?.category_id || query?.category_slug;
    if (catFilter) {
      where.categories = {
        some: {
          OR: [
            { category_id: catFilter },
            { category: { slug: catFilter } },
          ],
        },
      };
    }

    if (query?.condition) {
      where.condition = query.condition as any;
    }

    if (query?.language) {
      where.language = query.language as any;
    }

    if (query?.min_price !== undefined || query?.max_price !== undefined) {
      where.price = {};
      if (query.min_price !== undefined) where.price.gte = Number(query.min_price);
      if (query.max_price !== undefined) where.price.lte = Number(query.max_price);
    }

    if (query?.city) {
      where.seller = {
        city: { contains: query.city, mode: 'insensitive' },
      };
    }

    if (query?.is_rare !== undefined) {
      where.is_rare = String(query.is_rare) === 'true' || query.is_rare === true;
    }

    if (query?.is_featured !== undefined) {
      where.is_featured = String(query.is_featured) === 'true' || query.is_featured === true;
    }

    if (query?.seller_id) {
      where.seller_id = query.seller_id;
    }

    let orderBy: Prisma.BookOrderByWithRelationInput[] = [
      { is_featured: 'desc' },
      { created_at: 'desc' },
    ];
    if (query?.sort === 'price_asc') {
      orderBy = [{ price: 'asc' }];
    } else if (query?.sort === 'price_desc') {
      orderBy = [{ price: 'desc' }];
    } else if (query?.sort === 'popular') {
      orderBy = [{ view_count: 'desc' }];
    }

    const [rows, total] = await Promise.all([
      this.prisma.book.findMany({
        where,
        include: BOOK_INCLUDE,
        orderBy,
        skip,
        take: limit,
      }),
      this.prisma.book.count({ where }),
    ]);

    return {
      data: rows.map((r) => formatHydratedBook(r)),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getBookById(id: string) {
    const book = await this.prisma.book.findUnique({
      where: { id },
      include: BOOK_INCLUDE,
    });
    return formatHydratedBook(book);
  }

  async createBook(data: {
    seller_id: string;
    shop_id?: string;
    title_en: string;
    title_bn: string;
    author_id?: string;
    publisher_id?: string;
    category_ids: string[];
    description: string;
    condition: BookCondition;
    language?: BookLanguage;
    price: number;
    original_price?: number;
    edition?: string;
    publication_year?: number;
    is_rare?: boolean;
    stock_count?: number;
    weight_bucket?: WeightBucket;
    images: string[];
  }) {
    const uniqueCategoryIds = [...new Set((data.category_ids || []).filter(Boolean))];
    const created = await this.prisma.book.create({
      data: {
        seller_id: data.seller_id,
        shop_id: data.shop_id || null,
        title_en: data.title_en,
        title_bn: data.title_bn,
        author_id: data.author_id || null,
        publisher_id: data.publisher_id || null,
        description: data.description,
        condition: data.condition as any,
        language: (data.language || BookLanguage.BN) as any,
        price: Number(data.price),
        original_price: data.original_price ? Number(data.original_price) : null,
        edition: data.edition || null,
        publication_year: data.publication_year ? Number(data.publication_year) : null,
        is_rare: Boolean(data.is_rare),
        is_featured: false,
        stock_count: data.stock_count ?? 1,
        status: BookStatus.PENDING_REVIEW as any,
        view_count: 0,
        weight_bucket: (data.weight_bucket || WeightBucket.UNDER_300G) as any,
        images: {
          create: (data.images || []).map((url, idx) => ({
            url,
            sort_order: idx,
            is_primary: idx === 0,
          })),
        },
        categories:
          uniqueCategoryIds.length > 0
            ? {
                create: uniqueCategoryIds.map((category_id) => ({ category_id })),
              }
            : undefined,
      },
      include: BOOK_INCLUDE,
    });

    return formatHydratedBook(created);
  }

  async updateBook(id: string, data: Record<string, any>) {
    const scalarData: Prisma.BookUncheckedUpdateInput = {};
    const scalarKeys = [
      'title_en',
      'title_bn',
      'author_id',
      'publisher_id',
      'description',
      'condition',
      'language',
      'price',
      'original_price',
      'edition',
      'publication_year',
      'is_rare',
      'stock_count',
      'weight_bucket',
    ];
    for (const key of scalarKeys) {
      if (data[key] !== undefined) {
        (scalarData as any)[key] = data[key];
      }
    }

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        if (Array.isArray(data.images)) {
          await tx.bookImage.deleteMany({ where: { book_id: id } });
          await tx.bookImage.createMany({
            data: data.images.map((url: string, idx: number) => ({
              book_id: id,
              url,
              sort_order: idx,
              is_primary: idx === 0,
            })),
          });
        }

        if (Array.isArray(data.category_ids)) {
          const uniqueCats = [...new Set(data.category_ids.filter(Boolean))] as string[];
          await tx.bookCategory.deleteMany({ where: { book_id: id } });
          if (uniqueCats.length > 0) {
            await tx.bookCategory.createMany({
              data: uniqueCats.map((category_id) => ({ book_id: id, category_id })),
            });
          }
        }

        return tx.book.update({
          where: { id },
          data: scalarData,
          include: BOOK_INCLUDE,
        });
      }, { timeout: 15000, maxWait: 10000 });

      return formatHydratedBook(updated);
    } catch (err: any) {
      if (err?.code === 'P2025') return null;
      throw err;
    }
  }

  async deleteBook(id: string) {
    try {
      await this.prisma.book.delete({ where: { id } });
      return { deleted: true };
    } catch (err: any) {
      if (err?.code === 'P2025') return { deleted: false };
      throw err;
    }
  }

  async getPendingBooks() {
    const rows = await this.prisma.book.findMany({
      where: { status: BookStatus.PENDING_REVIEW as any },
      include: BOOK_INCLUDE,
      orderBy: { created_at: 'desc' },
    });
    return rows.map((r) => formatHydratedBook(r));
  }

  async setBookStatus(id: string, status: BookStatus) {
    try {
      const updated = await this.prisma.book.update({
        where: { id },
        data: { status: status as any },
        include: BOOK_INCLUDE,
      });
      return formatHydratedBook(updated);
    } catch (err: any) {
      if (err?.code === 'P2025') return null;
      throw err;
    }
  }

  async searchAuthors(q: string) {
    const clean = (q || '').trim();
    if (!clean) {
      return this.prisma.author.findMany({ take: 20, orderBy: { name_en: 'asc' } });
    }
    return this.prisma.author.findMany({
      where: {
        OR: [
          { name_en: { contains: clean, mode: 'insensitive' } },
          { name_bn: { contains: clean, mode: 'insensitive' } },
        ],
      },
      take: 20,
    });
  }

  async createAuthorRequest(data: { name_en: string; name_bn: string }) {
    return this.prisma.pendingAuthorRequest.create({
      data: {
        name_en: data.name_en,
        name_bn: data.name_bn,
      },
    });
  }

  async getPublishers() {
    return this.prisma.publisher.findMany({ orderBy: { name_en: 'asc' } });
  }
}
