import { v4 as uuidv4 } from 'uuid';
import { PrismaService } from '../common/prisma.service';
import { CategoriesRepository } from '../modules/categories/categories.repository';
import { BooksRepository } from '../modules/books/books.repository';
import { WishlistRepository } from '../modules/wishlist/wishlist.repository';
import { ReviewsRepository } from '../modules/reviews/reviews.repository';
import { createTestPrismaService } from './test-db.helper';
import {
  BookCondition,
  BookLanguage,
  BookStatus,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
} from '@boi-hat/shared-types';

describe('Prisma Repositories Integration (Real Postgres test_boihat schema)', () => {
  let prisma: PrismaService;
  let categoriesRepo: CategoriesRepository;
  let booksRepo: BooksRepository;
  let wishlistRepo: WishlistRepository;
  let reviewsRepo: ReviewsRepository;

  const createdUserIds: string[] = [];
  const createdCategoryIds: string[] = [];
  const createdBookIds: string[] = [];
  const createdOrderIds: string[] = [];

  beforeAll(async () => {
    prisma = await createTestPrismaService();
    categoriesRepo = new CategoriesRepository(prisma);
    booksRepo = new BooksRepository(prisma);
    wishlistRepo = new WishlistRepository(prisma);
    reviewsRepo = new ReviewsRepository(prisma);
  }, 30000);

  afterAll(async () => {
    // Clean up only the records created by this suite (safe for parallel runs)
    if (createdOrderIds.length > 0) {
      await prisma.review.deleteMany({ where: { order_id: { in: createdOrderIds } } });
      await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
    }
    if (createdBookIds.length > 0) {
      await prisma.wishlist.deleteMany({ where: { book_id: { in: createdBookIds } } });
      await prisma.book.deleteMany({ where: { id: { in: createdBookIds } } });
    }
    if (createdCategoryIds.length > 0) {
      await prisma.category.deleteMany({ where: { id: { in: createdCategoryIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  }, 30000);

  async function createTestUser(role: 'buyer' | 'seller' | 'admin' = 'seller') {
    const suffix = uuidv4().slice(0, 8);
    const user = await prisma.user.create({
      data: {
        name: `Test ${role} ${suffix}`,
        username: `test_${role}_${suffix}`,
        email: `test_${role}_${suffix}@example.com`,
        role,
        city: 'Dhaka',
        email_verified_at: new Date(),
      },
    });
    createdUserIds.push(user.id);
    return user;
  }

  describe('CategoriesRepository (Postgres)', () => {
    it('creates parent + child categories, builds tree, updates, and deletes', async () => {
      const slugBase = `pg-cat-${uuidv4().slice(0, 8)}`;
      const parent = await categoriesRepo.createCategory({
        name_en: `Literature ${slugBase}`,
        name_bn: 'সাহিত্য',
        slug: slugBase,
      });
      createdCategoryIds.push(parent.id);
      expect(parent.level).toBe(1);

      const child = await categoriesRepo.createCategory({
        name_en: `Fiction ${slugBase}`,
        name_bn: 'উপন্যাস',
        parent_id: parent.id,
        slug: `${slugBase}-child`,
      });
      createdCategoryIds.push(child.id);
      expect(child.level).toBe(2);

      const tree = await categoriesRepo.getCategoriesTree();
      const foundParent = tree.find((c: any) => c.id === parent.id);
      expect(foundParent).toBeDefined();
      expect(foundParent.children.some((c: any) => c.id === child.id)).toBe(true);

      const updated = await categoriesRepo.updateCategory(child.id, { name_en: 'Updated Fiction' });
      expect(updated?.name_en).toBe('Updated Fiction');

      const del = await categoriesRepo.deleteCategory(child.id);
      expect(del.deleted).toBe(true);
    }, 15000);
  });

  describe('BooksRepository + WishlistRepository + ReviewsRepository (Postgres)', () => {
    it('persists books as PENDING_REVIEW, approves, filters, wishlists, and reviews with atomic rating update', async () => {
      const seller = await createTestUser('seller');
      const buyer = await createTestUser('buyer');

      const catSlug = `pg-books-cat-${uuidv4().slice(0, 8)}`;
      const category = await categoriesRepo.createCategory({
        name_en: 'Classic Novels',
        name_bn: 'ক্লাসিক উপন্যাস',
        slug: catSlug,
      });
      createdCategoryIds.push(category.id);

      // 1. Create book -> starts as PENDING_REVIEW
      const created = await booksRepo.createBook({
        seller_id: seller.id,
        title_en: 'Pather Panchali PG Test',
        title_bn: 'পথের পাঁচালী',
        category_ids: [category.id],
        description: 'Classic Bengali novel in great condition',
        condition: BookCondition.LIKE_NEW,
        language: BookLanguage.BN,
        price: 350,
        images: [
          'https://example.com/p1.jpg',
          'https://example.com/p2.jpg',
          'https://example.com/p3.jpg',
        ],
      });
      expect(created).toBeDefined();
      createdBookIds.push(created!.id);
      expect(created!.status).toBe(BookStatus.PENDING_REVIEW);
      expect(created!.images).toHaveLength(3);
      expect(created!.categories).toHaveLength(1);

      // Pending list contains the book
      const pending = await booksRepo.getPendingBooks();
      expect(pending.some((b: any) => b.id === created!.id)).toBe(true);

      // Approve book -> ACTIVE
      const approved = await booksRepo.setBookStatus(created!.id, BookStatus.ACTIVE);
      expect(approved?.status).toBe(BookStatus.ACTIVE);

      // Search & filter via Postgres
      const searchRes = await booksRepo.getBooks({
        q: 'Pather Panchali PG Test',
        category: catSlug,
        min_price: 200,
        max_price: 500,
      } as any);
      expect(searchRes.data.some((b: any) => b.id === created!.id)).toBe(true);

      // Update book whitelisted fields
      const updatedBook = await booksRepo.updateBook(created!.id, { price: 320 });
      expect(updatedBook?.price).toBe(320);

      // 2. WishlistRepository (Postgres)
      expect(await wishlistRepo.isBookWishlisted(buyer.id, created!.id)).toBe(false);
      await wishlistRepo.addToWishlist(buyer.id, created!.id);
      // Idempotent duplicate add
      await wishlistRepo.addToWishlist(buyer.id, created!.id);
      expect(await wishlistRepo.isBookWishlisted(buyer.id, created!.id)).toBe(true);

      const wishlist = await wishlistRepo.getWishlist(buyer.id);
      expect(wishlist.some((b: any) => b.id === created!.id)).toBe(true);

      await wishlistRepo.removeFromWishlist(buyer.id, created!.id);
      expect(await wishlistRepo.isBookWishlisted(buyer.id, created!.id)).toBe(false);

      // 3. ReviewsRepository (Postgres)
      const order = await prisma.order.create({
        data: {
          buyer_id: buyer.id,
          seller_id: seller.id,
          book_id: created!.id,
          price: 320,
          delivery_fee: 60,
          total_amount: 380,
          payment_method: PaymentMethod.COD as any,
          payment_status: PaymentStatus.PAID as any,
          order_status: OrderStatus.DELIVERED as any,
          delivery_address: 'Dhanmondi, Dhaka',
          delivered_at: new Date(),
        },
      });
      createdOrderIds.push(order.id);

      const review = await reviewsRepo.createReview(buyer.id, order.id, 5, 'Excellent book!');
      expect(review?.id).toBeDefined();
      expect(review?.rating).toBe(5);

      // Duplicate review rejected
      await expect(reviewsRepo.createReview(buyer.id, order.id, 4, 'Dup')).rejects.toThrow();

      // Seller rating atomically updated in Postgres users table
      const updatedSeller = await prisma.user.findUnique({ where: { id: seller.id } });
      expect(updatedSeller?.rating_count).toBe(1);
      expect(Number(updatedSeller?.rating_avg)).toBe(5);

      const fetchedOrderReview = await reviewsRepo.getReviewForOrder(order.id);
      expect(fetchedOrderReview?.id).toBe(review?.id);

      const sellerReviews = await reviewsRepo.getReviewsForUser(seller.id);
      expect(sellerReviews.some((r: any) => r.id === review?.id)).toBe(true);
    }, 60000);
  });
});
