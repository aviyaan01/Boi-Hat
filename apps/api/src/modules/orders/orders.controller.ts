import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  UseGuards,
  Req,
  HttpCode,
  HttpStatus,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { OrdersRepository } from './orders.repository';
import { BooksRepository } from '../books/books.repository';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';
import { OrderStatus, PaymentMethod, Role } from '@boi-hat/shared-types';
import { CreateOrderDto, RaiseDisputeDto, UpdateOrderStatusDto } from './dto/orders.dto';

@Controller('orders')
@UseGuards(JwtAuthGuard)
export class OrdersController {
  constructor(
    private readonly ordersRepo: OrdersRepository,
    private readonly booksRepo: BooksRepository,
  ) {}

  @Get('my')
  async getMyOrders(@Req() req: any) {
    return this.ordersRepo.getOrdersForUser(req.user.id);
  }

  @Post()
  async createOrder(@Req() req: any, @Body() body: CreateOrderDto) {
    const book = await this.booksRepo.getBookById(body.book_id);
    if (!book) {
      throw new NotFoundException('Book not found');
    }

    if (book.seller_id === req.user.id) {
      throw new BadRequestException('You cannot purchase your own listed book.');
    }

    const order = await this.ordersRepo.createOrder({
      buyer_id: req.user.id,
      seller_id: book.seller_id,
      book_id: book.id,
      delivery_address: body.delivery_address,
      delivery_city: body.delivery_city,
      payment_method: body.payment_method || PaymentMethod.COD,
      courier_provider: body.courier_provider,
    });

    return order;
  }

  @Get(':id')
  async getOrderById(@Param('id') id: string, @Req() req: any) {
    const order = await this.ordersRepo.getOrderById(id);
    if (!order) {
      throw new NotFoundException('Order not found');
    }

    if (
      order.buyer_id !== req.user.id &&
      order.seller_id !== req.user.id &&
      req.user.role !== Role.ADMIN
    ) {
      throw new ForbiddenException('You do not have permission to view this order');
    }

    return order;
  }

  @Patch(':id/status')
  async updateStatus(
    @Param('id') id: string,
    @Req() req: any,
    @Body() body: UpdateOrderStatusDto,
  ) {
    const order = await this.ordersRepo.getOrderById(id);
    if (!order) {
      throw new NotFoundException('Order not found');
    }

    const isSeller = order.seller_id === req.user.id;
    const isBuyer = order.buyer_id === req.user.id;
    const isAdmin = req.user.role === Role.ADMIN;

    if (!isSeller && !isBuyer && !isAdmin) {
      throw new ForbiddenException('Permission denied');
    }

    const currentStatus = order.order_status as OrderStatus;
    const nextStatus = body.status;

    // DELIVERED may ONLY be set by a verified courier webhook or admin
    if (nextStatus === OrderStatus.DELIVERED && !isAdmin) {
      throw new ForbiddenException(
        'DELIVERED status may only be set by a verified courier webhook or admin.',
      );
    }

    if (!isAdmin) {
      if (isBuyer && !isSeller) {
        // Buyer may only cancel before shipping (confirm receipt uses POST /orders/:id/confirm-receipt)
        if (nextStatus !== OrderStatus.CANCELLED) {
          throw new ForbiddenException('Buyer may only cancel an order before shipping.');
        }
        if (currentStatus !== OrderStatus.PENDING && currentStatus !== OrderStatus.CONFIRMED) {
          throw new BadRequestException('Order cannot be cancelled once it has been shipped.');
        }
      } else if (isSeller) {
        if (
          nextStatus !== OrderStatus.CONFIRMED &&
          nextStatus !== OrderStatus.SHIPPED &&
          nextStatus !== OrderStatus.CANCELLED
        ) {
          throw new ForbiddenException('Seller may only confirm, ship, or cancel an order.');
        }
        if (nextStatus === OrderStatus.CONFIRMED && currentStatus !== OrderStatus.PENDING) {
          throw new BadRequestException('Only pending orders can be confirmed.');
        }
        if (
          nextStatus === OrderStatus.SHIPPED &&
          currentStatus !== OrderStatus.PENDING &&
          currentStatus !== OrderStatus.CONFIRMED
        ) {
          throw new BadRequestException('Only pending or confirmed orders can be marked shipped.');
        }
        if (
          nextStatus === OrderStatus.CANCELLED &&
          currentStatus !== OrderStatus.PENDING &&
          currentStatus !== OrderStatus.CONFIRMED
        ) {
          throw new BadRequestException('Order cannot be cancelled after shipping.');
        }
      }
    }

    const updated = await this.ordersRepo.updateOrderStatus(
      id,
      nextStatus,
      body.courier_tracking_id,
      isAdmin && nextStatus === OrderStatus.DELIVERED ? { verifiedSource: 'admin' } : undefined,
    );
    return updated;
  }

  @Post(':id/confirm-receipt')
  @HttpCode(HttpStatus.OK)
  async confirmReceipt(@Param('id') id: string, @Req() req: any) {
    const order = await this.ordersRepo.getOrderById(id);
    if (!order) {
      throw new NotFoundException('Order not found');
    }
    if (order.buyer_id !== req.user.id) {
      throw new ForbiddenException('Only the buyer can confirm receipt of this order.');
    }
    if (order.order_status !== OrderStatus.DELIVERED) {
      throw new BadRequestException('Receipt can only be confirmed after the order is delivered.');
    }

    const updated = await this.ordersRepo.updateOrder(id, {
      buyer_confirmed_at: order.buyer_confirmed_at || new Date().toISOString(),
    });
    return updated;
  }

  @Post(':id/dispute')
  async raiseDispute(
    @Param('id') id: string,
    @Req() req: any,
    @Body() body: RaiseDisputeDto,
  ) {
    const order = await this.ordersRepo.getOrderById(id);
    if (!order) {
      throw new NotFoundException('Order not found');
    }

    if (order.buyer_id !== req.user.id && req.user.role !== Role.ADMIN) {
      throw new ForbiddenException('Only the buyer or an admin can raise an order dispute.');
    }

    if (!order.delivered_at) {
      throw new BadRequestException('Dispute can only be opened after delivery.');
    }

    const now = new Date();
    if (order.dispute_window_expires_at && now > new Date(order.dispute_window_expires_at)) {
      throw new BadRequestException('The 48-hour buyer protection dispute window has expired.');
    }

    const result = await this.ordersRepo.raiseDispute(
      id,
      req.user.id,
      body.reason || 'Buyer raised a dispute',
      body.evidence || [],
    );
    return {
      message: 'Dispute submitted successfully. Admin mediation in progress.',
      dispute: result.dispute,
      order: result.order,
    };
  }
}
