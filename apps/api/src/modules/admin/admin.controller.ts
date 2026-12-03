import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Query,
  Body,
  Req,
  UseGuards,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { BooksRepository } from '../books/books.repository';
import { OrdersRepository } from '../orders/orders.repository';
import { WalletRepository } from '../wallet/wallet.repository';
import { UsersRepository } from '../users/users.repository';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';
import { RolesGuard } from '../../common/roles.guard';
import { Roles } from '../../common/roles.decorator';
import { Role, BookStatus } from '@boi-hat/shared-types';
import { AdminResetPasswordDto, ResolveDisputeDto } from './dto/admin.dto';
import { hashPassword, validatePasswordStrength } from '../auth/password-policy';

@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly booksRepo: BooksRepository,
    private readonly ordersRepo: OrdersRepository,
    private readonly walletRepo: WalletRepository,
    private readonly usersRepo: UsersRepository,
  ) {}

  @Post('users/:id/reset-password')
  async resetUserPassword(
    @Param('id') id: string,
    @Body() body: AdminResetPasswordDto,
  ) {
    const user = await this.usersRepo.getUserById(id);
    if (!user) throw new NotFoundException('User not found');

    validatePasswordStrength(body.new_password, user.username || undefined);
    const passwordHash = await hashPassword(body.new_password);
    await this.usersRepo.updatePasswordAndRevokeSessions(id, passwordHash);

    return {
      success: true,
      user_id: id,
      message: 'Password reset and all active sessions revoked.',
    };
  }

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

  @Get('disputes')
  async getDisputes(@Query('status') status?: string) {
    return this.ordersRepo.getDisputes(status);
  }

  @Post('disputes/:id/resolve')
  async resolveDispute(
    @Param('id') id: string,
    @Req() req: any,
    @Body() body: ResolveDisputeDto,
  ) {
    return this.ordersRepo.resolveDispute(
      id,
      req.user.id,
      body.resolution,
      body.resolution_notes,
    );
  }

  @Get('payouts')
  async getPayouts(@Query('status') status?: string) {
    return this.walletRepo.getPayoutRequests(status);
  }

  @Patch('payouts/:id/approve')
  async approvePayout(@Param('id') id: string) {
    return this.walletRepo.approvePayout(id);
  }

  @Patch('payouts/:id/reject')
  async rejectPayout(@Param('id') id: string) {
    return this.walletRepo.rejectPayout(id);
  }

  @Patch('payouts/:id/mark-paid')
  async markPayoutPaid(@Param('id') id: string) {
    return this.walletRepo.markPayoutPaid(id);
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
