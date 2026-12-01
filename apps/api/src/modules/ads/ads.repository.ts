import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { AdPackage, FeaturedPackage, FeaturedStatus } from '@boi-hat/shared-types';

const TX_OPTIONS = { timeout: 15000, maxWait: 10000 };

export const AD_PACKAGES: AdPackage[] = [
  {
    id: FeaturedPackage.URGENT_3D,
    name_en: 'Urgent Sale (3 Days)',
    name_bn: 'জরুরি বিক্রি (৩ দিন)',
    duration_days: 3,
    price: 20,
    badge_label_en: 'Urgent',
    badge_label_bn: 'জরুরি',
    description_en: 'Highlight your listing with an urgent badge to sell within 72 hours.',
    description_bn: 'বইটি দ্রুত বিক্রি করতে ৩ দিনের জন্য জরুরি ব্যাজ সহ সবার উপরে দেখান।',
  },
  {
    id: FeaturedPackage.FEATURED_5D,
    name_en: 'Featured Listing (5 Days)',
    name_bn: 'ফিচার্ড বিজ্ঞাপন (৫ দিন)',
    duration_days: 5,
    price: 35,
    badge_label_en: 'Featured',
    badge_label_bn: 'ফিচার্ড',
    description_en: 'Promote your book at the top of category and search results for 5 days.',
    description_bn: '৫ দিনের জন্য ক্যাটাগরি ও সার্চ রেজাল্ট পেজের শীর্ষে সবার উপরে বিজ্ঞাপন।',
  },
  {
    id: FeaturedPackage.FEATURED_HOME_7D,
    name_en: 'Homepage Spotlight (7 Days)',
    name_bn: 'হোমপেজ ফিচার্ড (৭ দিন)',
    duration_days: 7,
    price: 50,
    badge_label_en: 'Top Featured',
    badge_label_bn: 'টপ ফিচার্ড',
    description_en: 'Maximum visibility on the homepage and across all searches for 7 days.',
    description_bn: '৭ দিনের জন্য হোমপেজের মূল ব্যানারে এবং সব ব্রাউজিং পেজে সর্বোচ্চ ভিউ।',
  },
];

@Injectable()
export class AdsRepository {
  constructor(private readonly prisma: PrismaService) {}

  private formatAd(ad: any) {
    return {
      ...ad,
      starts_at: ad.starts_at instanceof Date ? ad.starts_at.toISOString() : ad.starts_at,
      expires_at: ad.expires_at instanceof Date ? ad.expires_at.toISOString() : ad.expires_at,
      created_at: ad.created_at instanceof Date ? ad.created_at.toISOString() : ad.created_at,
      updated_at: ad.updated_at instanceof Date ? ad.updated_at.toISOString() : ad.updated_at,
    };
  }

  getAdPackages(): AdPackage[] {
    return AD_PACKAGES;
  }

  async getAdPackage(packageId: FeaturedPackage): Promise<AdPackage | null> {
    return AD_PACKAGES.find((p) => p.id === packageId) || null;
  }

  async createFeaturedAd(
    userId: string,
    bookId: string,
    packageType: FeaturedPackage,
    paymentId?: string,
  ) {
    const pkg = AD_PACKAGES.find((p) => p.id === packageType);
    if (!pkg) throw new BadRequestException('অবৈধ প্যাকেজ নির্বাচন');

    const ad = await this.prisma.$transaction(async (tx) => {
      const book = await tx.book.findUnique({ where: { id: bookId } });
      if (!book) throw new NotFoundException('বইটি পাওয়া যায়নি');
      if (book.seller_id !== userId) {
        throw new BadRequestException('শুধুমাত্র বইটির বিক্রেতা ফিচার করতে পারবেন');
      }

      const now = new Date();
      const expiresAt = new Date(now.getTime() + pkg.duration_days * 24 * 3600 * 1000);

      const created = await tx.featuredAd.create({
        data: {
          book_id: bookId,
          shop_id: book.shop_id || null,
          package_type: packageType as any,
          fee_paid: pkg.price,
          starts_at: now,
          expires_at: expiresAt,
          status: FeaturedStatus.ACTIVE as any,
          payment_id: paymentId || null,
        },
      });

      await tx.book.update({
        where: { id: bookId },
        data: { is_featured: true },
      });

      return created;
    }, TX_OPTIONS);

    return this.formatAd(ad);
  }

  async checkExpiredAds() {
    const now = new Date();

    return this.prisma.$transaction(async (tx) => {
      const expired = await tx.featuredAd.findMany({
        where: {
          status: FeaturedStatus.ACTIVE as any,
          expires_at: { lte: now },
        },
        select: { id: true, book_id: true },
      });

      if (expired.length === 0) {
        return { expiredCount: 0 };
      }

      await tx.featuredAd.updateMany({
        where: { id: { in: expired.map((e) => e.id) } },
        data: { status: FeaturedStatus.EXPIRED as any },
      });

      const affectedBookIds = Array.from(
        new Set(expired.map((e) => e.book_id).filter((id): id is string => Boolean(id))),
      );

      for (const bookId of affectedBookIds) {
        const otherActive = await tx.featuredAd.count({
          where: {
            book_id: bookId,
            status: FeaturedStatus.ACTIVE as any,
            expires_at: { gt: now },
          },
        });
        if (otherActive === 0) {
          await tx.book.updateMany({
            where: { id: bookId },
            data: { is_featured: false },
          });
        }
      }

      return { expiredCount: expired.length };
    }, TX_OPTIONS);
  }

  async getActiveFeaturedAds(bookId?: string) {
    const now = new Date();
    const ads = await this.prisma.featuredAd.findMany({
      where: {
        status: FeaturedStatus.ACTIVE as any,
        expires_at: { gt: now },
        ...(bookId ? { book_id: bookId } : {}),
      },
      orderBy: { expires_at: 'desc' },
    });
    return ads.map((ad) => this.formatAd(ad));
  }
}
