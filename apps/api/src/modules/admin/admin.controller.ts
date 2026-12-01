import {
  Controller,
  Get,
  Patch,
  Param,
  UseGuards,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { BooksRepository } from '../books/books.repository';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';
import { RolesGuard } from '../../common/roles.guard';
import { Roles } from '../../common/roles.decorator';
import { Role, BookStatus } from '@boi-hat/shared-types';

@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly booksRepo: BooksRepository,
  ) {}

  @Get('books/pending')
  async getPendingBooks() {
    return this.booksRepo.getPendingBooks();
  }

  @Patch('books/:id/approve')
  async approveBook(@Param('id') id: string) {
    const book = await this.booksRepo.setBookStatus(id, BookStatus.ACTIVE);
    if (!book) throw new NotFoundException('Book not found');
    return book;
  }

  @Patch('books/:id/reject')
  async rejectBook(@Param('id') id: string) {
    const book = await this.booksRepo.setBookStatus(id, BookStatus.REMOVED);
    if (!book) throw new NotFoundException('Book not found');
    return book;
  }

  @Get('reports')
  async getReports() {
    return this.prisma.report.findMany({ orderBy: { created_at: 'desc' } });
  }

  @Get('metrics')
  async getMetrics() {
    const [totalUsers, totalListings, pendingReviews, totalShops, orderAgg] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.book.count({ where: { status: BookStatus.ACTIVE as any } }),
      this.prisma.book.count({ where: { status: BookStatus.PENDING_REVIEW as any } }),
      this.prisma.shop.count(),
      this.prisma.order.aggregate({
        _count: { id: true },
        _sum: { total_amount: true },
      }),
    ]);

    return {
      totalUsers,
      totalListings,
      totalOrders: orderAgg._count.id || 0,
      gmv: orderAgg._sum.total_amount || 0,
      totalShops,
      pendingReviews,
    };
  }
}
