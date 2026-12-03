import { v4 as uuidv4 } from 'uuid';
import { PrismaService } from '../../common/prisma.service';
import { createTestPrismaService } from '../../test/test-db.helper';
import { RecommendationsRepository } from './recommendations.repository';
import { BookCondition, BookStatus } from '@boi-hat/shared-types';

describe('Phase 2: Recommendations, Wishlists & Behavior Tracking', () => {
  let prisma: PrismaService;
  let recRepo: RecommendationsRepository;
  let testUserId: string;
  let sellerId: string;
  let authorId: string;
  let categoryId: string;
  const createdBookIds: string[] = [];

  beforeAll(async () => {
    prisma = await createTestPrismaService();
    recRepo = new RecommendationsRepository(prisma);

    const suffix = uuidv4().slice(0, 8);
    testUserId = `u-rec-user-${suffix}`;
    sellerId = `u-rec-seller-${suffix}`;
    await prisma.user.createMany({
      data: [
        { id: testUserId, username: `${testUserId}@test.local`, name: 'Rec User', role: 'buyer' },
        { id: sellerId, username: `${sellerId}@test.local`, name: 'Rec Seller', role: 'seller' },
      ],
    });

    const author = await prisma.author.create({
      data: {
        id: `a-rec-${suffix}`,
        name_en: `Humayun Ahmed ${suffix}`,
        name_bn: `à¦¹à§à¦®à¦¾à§Ÿà§‚à¦¨ à¦†à¦¹à¦®à§‡à¦¦ ${suffix}`,
        aliases: [],
      },
    });
    authorId = author.id;

    const category = await prisma.category.create({
      data: {
        id: `c-rec-${suffix}`,
        name_en: `Literature ${suffix}`,
        name_bn: `à¦¸à¦¾à¦¹à¦¿à¦¤à§à¦¯ ${suffix}`,
        slug: `lit-rec-${suffix}`,
        level: 1,
      },
    });
    categoryId = category.id;

    for (let i = 0; i < 5; i++) {
      const book = await prisma.book.create({
        data: {
          id: `b-rec-${i}-${suffix}`,
          seller_id: sellerId,
          author_id: i === 0 ? authorId : null,
          title_en: `Rec Book ${i}`,
          title_bn: `à¦¬à¦‡ ${i}`,
          description: 'Recommendation test book',
          condition: BookCondition.GOOD as any,
          price: 200 + i * 20,
          view_count: 50 - i * 5,
          status: BookStatus.ACTIVE as any,
          categories: i === 0 ? { create: { category_id: categoryId } } : undefined,
        },
      });
      createdBookIds.push(book.id);
    }
  }, 30000);

  afterAll(async () => {
    if (createdBookIds.length > 0) {
      await prisma.book.deleteMany({ where: { id: { in: createdBookIds } } }).catch(() => {});
    }
    await prisma.category.deleteMany({ where: { id: categoryId } }).catch(() => {});
    await prisma.author.deleteMany({ where: { id: authorId } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: [testUserId, sellerId] } } }).catch(() => {});
    await prisma.$disconnect();
  }, 30000);

  it('should save onboarding preferences with initial weight 5.0 and return personalized feed', async () => {
    const res = await recRepo.saveOnboardingPreferences(testUserId, {
      category_ids: [categoryId, 'cat-extra-1', 'cat-extra-2'],
      author_ids: [authorId],
      languages: ['bn'],
    });

    expect(res.success).toBe(true);
    expect(res.count).toBe(5);

    const feed = await recRepo.getPersonalizedFeed(testUserId, 5);
    expect(feed.length).toBeGreaterThan(0);

    const topBook = feed[0];
    expect(topBook.author_id).toBe(authorId);
  });

  it('should handle cold start / unauthenticated by returning trending books', async () => {
    const feed = await recRepo.getPersonalizedFeed(undefined, 4);
    expect(feed.length).toBe(4);
    expect(feed[0].view_count).toBeGreaterThanOrEqual(feed[1].view_count);
  });

  it('should save and delete custom search filters', async () => {
    const query = { q: 'à¦°à¦¬à§€à¦¨à§à¦¦à§à¦°à¦¨à¦¾à¦¥', min_price: 100, max_price: 500 };
    const saved = await recRepo.saveSearch(testUserId, query, true);
    expect(saved.id).toBeTruthy();
    expect((saved.query_json as any).q).toBe('à¦°à¦¬à§€à¦¨à§à¦¦à§à¦°à¦¨à¦¾à¦¥');

    const searches = await recRepo.getSavedSearches(testUserId);
    expect(searches.length).toBe(1);

    await recRepo.deleteSavedSearch(testUserId, saved.id);
    const searchesAfter = await recRepo.getSavedSearches(testUserId);
    expect(searchesAfter.length).toBe(0);
  });

  it('should log behavior events and dynamically boost user preference weights', async () => {
    await recRepo.logBehaviorEvent(testUserId, 'purchase', createdBookIds[0]);

    const prefs = await recRepo.getUserPreferences(testUserId);
    expect(prefs.length).toBeGreaterThan(0);
    const authorPref = prefs.find((p) => p.type === 'author' && p.ref_id === authorId);
    expect(authorPref?.weight).toBeGreaterThanOrEqual(10);
  });
});
