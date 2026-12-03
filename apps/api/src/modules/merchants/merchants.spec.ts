import { Test, TestingModule } from '@nestjs/testing';
import { v4 as uuidv4 } from 'uuid';
import { MerchantsService } from './merchants.service';
import { MerchantsRepository } from './merchants.repository';
import { BooksRepository } from '../books/books.repository';
import { PrismaService } from '../../common/prisma.service';
import { createTestPrismaService } from '../../test/test-db.helper';
import { BookCondition } from '@boi-hat/shared-types';

describe('MerchantsService', () => {
  let service: MerchantsService;
  let prisma: PrismaService;
  let booksRepo: BooksRepository;
  let sellerId: string;
  const createdBookIds: string[] = [];

  beforeAll(async () => {
    prisma = await createTestPrismaService();

    const module: TestingModule = await Test.createTestingModule({
      providers: [MerchantsService, MerchantsRepository, BooksRepository, PrismaService],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();

    service = module.get<MerchantsService>(MerchantsService);
    booksRepo = module.get<BooksRepository>(BooksRepository);

    const suffix = uuidv4().slice(0, 8);
    sellerId = `u-merch-seller-${suffix}`;
    await prisma.user.create({
      data: {
        id: sellerId,
        username: `${sellerId}@test.local`,
        name: 'Merchant Seller',
        role: 'merchant',
      },
    });
    await service.updateMyStore(sellerId, {
      name: `Nilkhet Book House ${suffix}`,
      address: 'Nilkhet, Dhaka',
      contact_phone: '01712345678',
    });
  }, 30000);

  afterAll(async () => {
    if (createdBookIds.length > 0) {
      await prisma.book.deleteMany({ where: { id: { in: createdBookIds } } }).catch(() => {});
    }
    await prisma.user.deleteMany({ where: { id: sellerId } }).catch(() => {});
    await prisma.$disconnect();
  }, 30000);

  it('should generate valid CSV template with correct headers', () => {
    const template = service.generateCsvTemplate();
    expect(template).toContain('isbn,title_bn,title_en,author,category,condition');
    expect(template).toContain('à¦œà§‹à¦›à¦¨à¦¾ à¦“ à¦œà¦¨à¦¨à§€à¦° à¦—à¦²à§à¦ª');
    expect(template).toContain('à¦¹à§à¦®à¦¾à§Ÿà§‚à¦¨ à¦†à¦¹à¦®à§‡à¦¦');
  });

  it('should parse and validate CSV rows correctly with Bengali and English mappings', () => {
    const csvData = `isbn,title_bn,author,category,condition,sale_price,original_price,stock_quantity
9789845023015,à¦¹à¦¿à¦®à§ à¦à¦¬à¦‚ à¦¹à¦¾à¦°à§à¦­à¦¾à¦°à§à¦¡ à¦ªà¦¿à¦à¦‡à¦šà¦¡à¦¿ à¦¬à¦²à§à¦Ÿà§ à¦­à¦¾à¦‡,à¦¹à§à¦®à¦¾à§Ÿà§‚à¦¨ à¦†à¦¹à¦®à§‡à¦¦,à¦‰à¦ªà¦¨à§à¦¯à¦¾à¦¸,GOOD,250,300,5
9789844583210,à¦•à¦ªà§‹à¦Ÿà§à¦°à¦¨à¦¿à¦• à¦¸à§à¦– à¦¦à§à¦ƒà¦–,à¦®à§à¦¹à¦®à§à¦®à¦¦ à¦œà¦¾à¦«à¦° à¦‡à¦•à¦¬à¦¾à¦²,à¦¸à¦¾à¦‡à¦¨à§à¦¸ à¦«à¦¿à¦•à¦¶à¦¨,LIKE_NEW,180,220,3
,à¦­à§à¦² à¦¦à¦¾à¦®à§‡à¦° à¦¬à¦‡,à¦…à¦œà¦¾à¦¨à¦¾ à¦²à§‡à¦–à¦•,à¦¸à¦¾à¦§à¦¾à¦°à¦£,GOOD,-50,100,1`;

    const preview = service.parseAndValidateCsv(csvData);
    expect(preview.total_rows).toBe(3);
    expect(preview.valid_rows).toBe(2);
    expect(preview.invalid_rows).toBe(1);

    expect(preview.items[0].title_bn).toBe('à¦¹à¦¿à¦®à§ à¦à¦¬à¦‚ à¦¹à¦¾à¦°à§à¦­à¦¾à¦°à§à¦¡ à¦ªà¦¿à¦à¦‡à¦šà¦¡à¦¿ à¦¬à¦²à§à¦Ÿà§ à¦­à¦¾à¦‡');
    expect(preview.items[0].is_valid).toBe(true);
    expect(preview.items[0].condition).toBe(BookCondition.GOOD);

    expect(preview.items[2].is_valid).toBe(false);
    expect(preview.items[2].errors.length).toBeGreaterThan(0);
  });

  it('should bulk import valid books and link them to the seller/shop catalog', async () => {
    const itemsToImport = [
      {
        isbn: '9789840001111',
        title_bn: 'à¦¨à§€à¦²à¦•à§à¦·à§‡à¦¤ à¦¸à§à¦ªà§‡à¦¶à¦¾à¦² à¦¬à¦‡ à§§',
        title_en: 'Nilkhet Special Book 1',
        author: 'à¦œà¦¾à¦«à¦° à¦‡à¦•à¦¬à¦¾à¦²',
        category: 'à¦•à¦¿à¦¶à§‹à¦° à¦¸à¦¾à¦¹à¦¿à¦¤à§à¦¯',
        condition: BookCondition.LIKE_NEW,
        price: 150,
        original_price: 200,
        stock_count: 2,
        shelf_location: 'Shelf-N01',
      },
      {
        isbn: '9789840002222',
        title_bn: 'à¦¨à§€à¦²à¦•à§à¦·à§‡à¦¤ à¦¸à§à¦ªà§‡à¦¶à¦¾à¦² à¦¬à¦‡ à§¨',
        title_en: 'Nilkhet Special Book 2',
        author: 'à¦¹à§à¦®à¦¾à§Ÿà§‚à¦¨ à¦†à¦¹à¦®à§‡à¦¦',
        category: 'à¦‰à¦ªà¦¨à§à¦¯à¦¾à¦¸',
        condition: BookCondition.GOOD,
        price: 320,
        original_price: 450,
        stock_count: 1,
        shelf_location: 'Shelf-N02',
      },
    ];

    const result = await service.bulkImport(sellerId, itemsToImport);
    expect(result.imported_count).toBe(2);
    expect(result.book_ids.length).toBe(2);
    createdBookIds.push(...result.book_ids);

    const book1 = await booksRepo.getBookById(result.book_ids[0]);
    expect(book1).toBeDefined();
    expect(book1?.title_bn).toBe('à¦¨à§€à¦²à¦•à§à¦·à§‡à¦¤ à¦¸à§à¦ªà§‡à¦¶à¦¾à¦² à¦¬à¦‡ à§§');
    expect(book1?.price).toBe(150);
  });

  it('should retrieve verified merchant shops with listing counts', async () => {
    const shops = await service.getAllShops();
    expect(shops.length).toBeGreaterThan(0);
    const myShop = shops.find((s) => s.user_id === sellerId);
    expect(myShop).toBeDefined();
    expect(typeof myShop.total_listings).toBe('number');
  });
});
