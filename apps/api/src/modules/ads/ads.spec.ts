import { Test, TestingModule } from '@nestjs/testing';
import { v4 as uuidv4 } from 'uuid';
import { AdsController } from './ads.controller';
import { AdsRepository } from './ads.repository';
import { PrismaService } from '../../common/prisma.service';
import { createTestPrismaService } from '../../test/test-db.helper';
import { BooksRepository } from '../books/books.repository';
import { PaymentsService } from '../payments/payments.service';
import { SslCommerzProvider } from '../payments/sslcommerz.provider';
import { CommonModule } from '../../common/common.module';
import { ConfigModule } from '@nestjs/config';
import { BookCondition, BookStatus, FeaturedPackage } from '@boi-hat/shared-types';

describe('Ads & Boosting (Phase 3)', () => {
  let controller: AdsController;
  let adsRepo: AdsRepository;
  let prisma: PrismaService;
  let booksRepo: BooksRepository;
  let seller: { id: string; username: string; name: string };
  let buyer: { id: string; username: string; name: string };
  let testBookId: string;

  beforeAll(async () => {
    prisma = await createTestPrismaService();

    const module: TestingModule = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), CommonModule],
      controllers: [AdsController],
      providers: [PaymentsService, SslCommerzProvider],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();

    controller = module.get<AdsController>(AdsController);
    adsRepo = module.get<AdsRepository>(AdsRepository);
    booksRepo = module.get<BooksRepository>(BooksRepository);

    const suffix = uuidv4().slice(0, 8);
    seller = {
      id: `u-ads-seller-${suffix}`,
      username: `u-ads-seller-${suffix}@test.local`,
      name: 'Ads Seller',
    };
    buyer = {
      id: `u-ads-buyer-${suffix}`,
      username: `u-ads-buyer-${suffix}@test.local`,
      name: 'Ads Buyer',
    };

    await prisma.user.createMany({
      data: [
        { id: seller.id, username: seller.username, name: seller.name, role: 'seller' },
        { id: buyer.id, username: buyer.username, name: buyer.name, role: 'buyer' },
      ],
    });

    const book = await prisma.book.create({
      data: {
        id: `b-ads-${uuidv4()}`,
        seller_id: seller.id,
        title_en: 'Ads Test Book',
        title_bn: 'à¦…à§à¦¯à¦¾à¦¡à¦¸ à¦Ÿà§‡à¦¸à§à¦Ÿ à¦¬à¦‡',
        description: 'Test book for ads',
        condition: BookCondition.GOOD as any,
        price: 300,
        stock_count: 1,
        status: BookStatus.ACTIVE as any,
        is_featured: false,
      },
    });
    testBookId = book.id;
  }, 30000);

  afterAll(async () => {
    if (testBookId) {
      await prisma.book.deleteMany({ where: { id: testBookId } }).catch(() => {});
    }
    await prisma.payment
      .deleteMany({ where: { user_id: { in: [seller.id, buyer.id] } } })
      .catch(() => {});
    await prisma.user
      .deleteMany({ where: { id: { in: [seller.id, buyer.id] } } })
      .catch(() => {});
    await prisma.$disconnect();
  }, 30000);

  it('should return all predefined ad packages with Section 10.1 pricing', () => {
    const packages = controller.getAdPackages();
    expect(packages.length).toBe(3);

    const urgent = packages.find((p) => p.id === FeaturedPackage.URGENT_3D);
    expect(urgent?.price).toBe(20);
    expect(urgent?.duration_days).toBe(3);

    const featured5d = packages.find((p) => p.id === FeaturedPackage.FEATURED_5D);
    expect(featured5d?.price).toBe(35);
    expect(featured5d?.duration_days).toBe(5);

    const featuredHome = packages.find((p) => p.id === FeaturedPackage.FEATURED_HOME_7D);
    expect(featuredHome?.price).toBe(50);
    expect(featuredHome?.duration_days).toBe(7);
  });

  it('should require payment when seller features their book (no pay_now:false bypass)', async () => {
    const res = await controller.featureBook(
      { user: seller },
      testBookId,
      { package_type: FeaturedPackage.FEATURED_5D },
    );

    expect(res.requires_payment).toBe(true);
    expect(res.transaction_id).toBeDefined();
    expect(res.amount).toBe(35);

    const updated = await booksRepo.getBookById(testBookId);
    expect(updated?.is_featured).toBe(false);
  });

  it('should reject non-owner trying to feature a book', async () => {
    await expect(
      controller.featureBook(
        { user: buyer },
        testBookId,
        { package_type: FeaturedPackage.URGENT_3D },
      ),
    ).rejects.toThrow();
  });

  it('should automatically expire ads whose duration has elapsed', async () => {
    const ad = await adsRepo.createFeaturedAd(seller.id, testBookId, FeaturedPackage.URGENT_3D);
    await prisma.featuredAd.update({
      where: { id: ad.id },
      data: { expires_at: new Date(Date.now() - 3600000) },
    });

    const expiryResult = await controller.runExpiryCheck();
    expect(expiryResult.expiredCount).toBeGreaterThanOrEqual(1);

    const checkedAd = await adsRepo.getActiveFeaturedAds(testBookId);
    expect(checkedAd.length).toBe(0);

    const updatedBook = await booksRepo.getBookById(testBookId);
    expect(updatedBook?.is_featured).toBe(false);
  });
});
