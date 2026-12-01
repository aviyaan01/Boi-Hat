import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { BookStatus } from '@boi-hat/shared-types';

const TX_OPTIONS = { timeout: 15000, maxWait: 10000 };

@Injectable()
export class RecommendationsRepository {
  constructor(private readonly prisma: PrismaService) {}

  // --- Saved Searches ---
  async getSavedSearches(userId: string) {
    const items = await this.prisma.savedSearch.findMany({
      where: { user_id: userId },
      orderBy: { created_at: 'desc' },
    });
    return items.map((s) => ({
      ...s,
      created_at: s.created_at.toISOString(),
      updated_at: s.updated_at.toISOString(),
    }));
  }

  async saveSearch(userId: string, query_json: any, notify_enabled: boolean = true) {
    const saved = await this.prisma.savedSearch.create({
      data: {
        user_id: userId,
        query_json: query_json ?? {},
        notify_enabled,
      },
    });
    return {
      ...saved,
      created_at: saved.created_at.toISOString(),
      updated_at: saved.updated_at.toISOString(),
    };
  }

  async deleteSavedSearch(userId: string, id: string) {
    await this.prisma.savedSearch.deleteMany({
      where: { id, user_id: userId },
    });
    return { success: true };
  }

  // --- User Preferences & Onboarding (Section 9.1) ---
  async saveOnboardingPreferences(
    userId: string,
    data: {
      category_ids: string[];
      author_ids?: string[];
      languages?: string[];
    },
  ) {
    const initialWeight = 5.0;
    const rows: Array<{ user_id: string; type: string; ref_id: string; weight: number }> = [];

    for (const catId of data.category_ids) {
      rows.push({ user_id: userId, type: 'category', ref_id: catId, weight: initialWeight });
    }
    if (data.author_ids) {
      for (const authId of data.author_ids) {
        rows.push({ user_id: userId, type: 'author', ref_id: authId, weight: initialWeight });
      }
    }
    if (data.languages) {
      for (const lang of data.languages) {
        rows.push({ user_id: userId, type: 'language', ref_id: lang, weight: initialWeight });
      }
    }

    const count = await this.prisma.$transaction(async (tx) => {
      await tx.userPreference.deleteMany({ where: { user_id: userId } });
      if (rows.length > 0) {
        await tx.userPreference.createMany({ data: rows });
      }
      return rows.length;
    }, TX_OPTIONS);

    return { success: true, count };
  }

  async getUserPreferences(userId: string) {
    const prefs = await this.prisma.userPreference.findMany({
      where: { user_id: userId },
      orderBy: { weight: 'desc' },
    });
    return prefs.map((p) => ({
      ...p,
      created_at: p.created_at.toISOString(),
      updated_at: p.updated_at.toISOString(),
    }));
  }

  // --- Behavior Event Logging (Section 9.2 Stage 2) ---
  async logBehaviorEvent(
    userId: string,
    actionType: string,
    bookId?: string,
    metadata: any = {},
  ) {
    if (!userId || userId === 'anonymous') {
      return {
        id: 'anonymous-event',
        user_id: 'anonymous',
        book_id: bookId || null,
        action_type: actionType,
        metadata: metadata || {},
        created_at: new Date().toISOString(),
      };
    }

    const userExists = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!userExists) {
      return {
        id: 'anonymous-event',
        user_id: userId,
        book_id: bookId || null,
        action_type: actionType,
        metadata: metadata || {},
        created_at: new Date().toISOString(),
      };
    }

    const weights: Record<string, number> = {
      purchase: 10,
      wishlist: 5,
      message: 4,
      search: 3,
      view: 2,
    };
    const addedWeight = weights[actionType] || 1;

    const event = await this.prisma.$transaction(async (tx) => {
      let validBook: { id: string; author_id: string | null; categories: { category_id: string }[] } | null = null;
      if (bookId) {
        validBook = await tx.book.findUnique({
          where: { id: bookId },
          select: {
            id: true,
            author_id: true,
            categories: { select: { category_id: true } },
          },
        });
      }

      const created = await tx.userBehaviorEvent.create({
        data: {
          user_id: userId,
          book_id: validBook ? validBook.id : null,
          action_type: actionType,
          metadata: metadata ?? {},
        },
      });

      if (validBook) {
        if (validBook.author_id) {
          const existingPref = await tx.userPreference.findFirst({
            where: { user_id: userId, type: 'author', ref_id: validBook.author_id },
          });
          if (existingPref) {
            await tx.userPreference.update({
              where: { id: existingPref.id },
              data: { weight: existingPref.weight + addedWeight },
            });
          } else {
            await tx.userPreference.create({
              data: {
                user_id: userId,
                type: 'author',
                ref_id: validBook.author_id,
                weight: addedWeight,
              },
            });
          }
        }

        for (const cl of validBook.categories) {
          const existingCatPref = await tx.userPreference.findFirst({
            where: { user_id: userId, type: 'category', ref_id: cl.category_id },
          });
          if (existingCatPref) {
            await tx.userPreference.update({
              where: { id: existingCatPref.id },
              data: { weight: existingCatPref.weight + addedWeight },
            });
          } else {
            await tx.userPreference.create({
              data: {
                user_id: userId,
                type: 'category',
                ref_id: cl.category_id,
                weight: addedWeight,
              },
            });
          }
        }
      }

      return created;
    }, TX_OPTIONS);

    return {
      ...event,
      created_at: event.created_at.toISOString(),
    };
  }

  // --- Personalized Recommendation Feed (Section 9.2 Stage 1) ---
  async getPersonalizedFeed(userId?: string, limit: number = 8) {
    const activeBooks = await this.prisma.book.findMany({
      where: { status: BookStatus.ACTIVE as any },
      include: {
        author: true,
        publisher: true,
        images: { orderBy: { sort_order: 'asc' } },
        categories: { include: { category: true } },
        seller: { select: { id: true, name: true, city: true, area: true, rating_avg: true } },
      },
      orderBy: { view_count: 'desc' },
      take: 100,
    });

    const formatBook = (b: any) => ({
      ...b,
      images: b.images || [],
      categories: (b.categories || []).map((bc: any) => bc.category),
      created_at: b.created_at.toISOString(),
      updated_at: b.updated_at.toISOString(),
    });

    if (!userId) {
      return activeBooks.slice(0, limit).map(formatBook);
    }

    const userPrefs = await this.prisma.userPreference.findMany({
      where: { user_id: userId },
    });

    if (userPrefs.length === 0) {
      return activeBooks.slice(0, limit).map(formatBook);
    }

    const prefCategoryMap = new Map<string, number>();
    const prefAuthorMap = new Map<string, number>();
    for (const p of userPrefs) {
      if (p.type === 'category') prefCategoryMap.set(p.ref_id, p.weight);
      if (p.type === 'author') prefAuthorMap.set(p.ref_id, p.weight);
    }

    const scored = activeBooks.map((b) => {
      let authorScore = 0;
      if (b.author_id && prefAuthorMap.has(b.author_id)) {
        authorScore = (prefAuthorMap.get(b.author_id) || 1) * 4;
      }

      let categoryScore = 0;
      for (const bc of b.categories) {
        if (prefCategoryMap.has(bc.category_id)) {
          categoryScore += (prefCategoryMap.get(bc.category_id) || 1) * 3;
        }
      }

      const popularityScore = Math.min(10, (b.view_count || 0) / 10);
      const ageHours = (Date.now() - b.created_at.getTime()) / (1000 * 3600);
      const recencyScore = Math.max(0, 10 - ageHours / 24);

      return {
        book: b,
        score: categoryScore + authorScore + recencyScore + popularityScore,
      };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((s) => formatBook(s.book));
  }

  // --- Notifications ---
  async getNotifications(userId: string) {
    const items = await this.prisma.notification.findMany({
      where: { user_id: userId },
      orderBy: { created_at: 'desc' },
    });
    return items.map((n) => ({
      ...n,
      created_at: n.created_at.toISOString(),
    }));
  }

  async markNotificationRead(id: string, userId: string) {
    const existing = await this.prisma.notification.findFirst({
      where: { id, user_id: userId },
    });
    if (!existing) return null;

    const updated = await this.prisma.notification.update({
      where: { id: existing.id },
      data: { is_read: true },
    });
    return {
      ...updated,
      created_at: updated.created_at.toISOString(),
    };
  }

  async markAllNotificationsRead(userId: string) {
    await this.prisma.notification.updateMany({
      where: { user_id: userId, is_read: false },
      data: { is_read: true },
    });
    return { success: true };
  }

  async createNotification(
    userId: string,
    title: string,
    body: string,
    type: string = 'new_book_match',
    dataJson?: any,
  ) {
    const notif = await this.prisma.notification.create({
      data: {
        user_id: userId,
        type,
        title,
        body,
        data_json: dataJson ?? undefined,
        is_read: false,
      },
    });
    return {
      ...notif,
      created_at: notif.created_at.toISOString(),
    };
  }
}
