import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  Req,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { BooksRepository } from './books.repository';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';
import { CreateBookDto, UpdateBookDto } from './dto/book.dto';
import { BookFilterQuery, Role } from '@boi-hat/shared-types';

@Controller()
export class BooksController {
  constructor(private readonly booksRepo: BooksRepository) {}

  @Get('books')
  async getBooks(@Query() query: BookFilterQuery) {
    return this.booksRepo.getBooks(query);
  }

  @Get('books/:id')
  async getBookById(@Param('id') id: string) {
    const book = await this.booksRepo.getBookById(id);
    if (!book) {
      throw new NotFoundException('Book not found');
    }
    return book;
  }

  @Post('books')
  @UseGuards(JwtAuthGuard)
  async createBook(@Req() req: any, @Body() dto: CreateBookDto) {
    // If rare book, enforce minimum 5 photos per Section 5.1 & Section 15
    if (dto.is_rare && (!dto.images || dto.images.length < 5)) {
      throw new BadRequestException(
        'Rare & Vintage listings strictly require a minimum of 5 photos (cover, spine, title page, and damage/condition close-up).',
      );
    }

    const created = await this.booksRepo.createBook({
      ...dto,
      seller_id: req.user.id,
    });

    return created;
  }

  @Patch('books/:id')
  @UseGuards(JwtAuthGuard)
  async updateBook(@Param('id') id: string, @Req() req: any, @Body() dto: UpdateBookDto) {
    const book = await this.booksRepo.getBookById(id);
    if (!book) {
      throw new NotFoundException('Book not found');
    }

    // Ownership check per Section 16
    if (book.seller_id !== req.user.id && req.user.role !== Role.ADMIN) {
      throw new ForbiddenException('You do not have permission to modify this listing');
    }

    // Strictly whitelist editable fields (status, seller_id, is_featured are never seller-editable)
    const allowedUpdate: Record<string, any> = {};
    const fields: Array<keyof UpdateBookDto> = [
      'title_en',
      'title_bn',
      'author_id',
      'publisher_id',
      'category_ids',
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
      'images',
    ];
    for (const key of fields) {
      if (dto[key] !== undefined) {
        allowedUpdate[key] = dto[key];
      }
    }

    const updated = await this.booksRepo.updateBook(id, allowedUpdate);
    return updated;
  }

  @Delete('books/:id')
  @UseGuards(JwtAuthGuard)
  async deleteBook(@Param('id') id: string, @Req() req: any) {
    const book = await this.booksRepo.getBookById(id);
    if (!book) {
      throw new NotFoundException('Book not found');
    }

    // Ownership check per Section 16
    if (book.seller_id !== req.user.id && req.user.role !== Role.ADMIN) {
      throw new ForbiddenException('You do not have permission to delete this listing');
    }

    return this.booksRepo.deleteBook(id);
  }

  @Post('books/upload-signature')
  @UseGuards(JwtAuthGuard)
  async getUploadSignature() {
    const timestamp = Math.round(new Date().getTime() / 1000);
    return {
      timestamp,
      cloudName: process.env.CLOUDINARY_CLOUD_NAME || 'demo',
      apiKey: process.env.CLOUDINARY_API_KEY || 'demo_key',
      signature: 'dev_mock_signature_' + timestamp,
      folder: 'boi_hat_listings',
    };
  }

  @Get('authors/search')
  async searchAuthors(@Query('q') q: string) {
    return this.booksRepo.searchAuthors(q || '');
  }

  @Post('authors/request-new')
  @UseGuards(JwtAuthGuard)
  async requestNewAuthor(
    @Body() body: { name_en: string; name_bn: string },
  ) {
    if (!body.name_en || !body.name_bn) {
      throw new BadRequestException('Both English and Bengali author names are required.');
    }
    return this.booksRepo.createAuthorRequest(body);
  }

  @Get('publishers')
  async getPublishers() {
    return this.booksRepo.getPublishers();
  }
}
