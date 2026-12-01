import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  UseGuards,
  Req,
  Res,
  NotFoundException,
} from '@nestjs/common';
import { Response } from 'express';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';
import { PaymentsService } from './payments.service';
import { InitPaymentDto, MockCompleteDto } from './dto/payments.dto';

@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @UseGuards(JwtAuthGuard)
  @Post('init')
  async initPayment(@Req() req: any, @Body() dto: InitPaymentDto) {
    return this.paymentsService.initPayment(req.user.id, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Post('sslcommerz/init')
  async initSslCommerz(@Req() req: any, @Body() dto: InitPaymentDto) {
    return this.paymentsService.initPayment(req.user.id, dto);
  }

  @Post('sslcommerz/webhook')
  async handleWebhook(@Body() payload: any) {
    return this.paymentsService.handleWebhook(payload);
  }

  @Post('sslcommerz/ipn')
  async handleIpn(@Body() payload: any) {
    return this.paymentsService.handleWebhook(payload);
  }

  @Post('sslcommerz/success')
  async handleSuccess(@Body() payload: any, @Res() res: Response) {
    await this.paymentsService.handleWebhook(payload);
    // Ignore any client/payload redirect_url; always redirect to whitelisted frontend URL
    const redirectUrl = this.paymentsService.buildSafeRedirectUrl('success', payload?.tran_id);
    return res.redirect(redirectUrl);
  }

  @Post('sslcommerz/fail')
  async handleFail(@Body() payload: any, @Res() res: Response) {
    await this.paymentsService.handleFailureOrCancel(payload?.tran_id, 'failed', payload);
    const redirectUrl = this.paymentsService.buildSafeRedirectUrl('failed', payload?.tran_id);
    return res.redirect(redirectUrl);
  }

  @Post('sslcommerz/cancel')
  async handleCancel(@Body() payload: any, @Res() res: Response) {
    await this.paymentsService.handleFailureOrCancel(payload?.tran_id, 'cancelled', payload);
    const redirectUrl = this.paymentsService.buildSafeRedirectUrl('cancelled', payload?.tran_id);
    return res.redirect(redirectUrl);
  }

  @UseGuards(JwtAuthGuard)
  @Post('mock/complete')
  async mockComplete(@Req() req: any, @Body() body: MockCompleteDto) {
    if (process.env.NODE_ENV === 'production') {
      throw new NotFoundException('Endpoint not available');
    }
    return this.paymentsService.handleMockComplete(
      req.user.id,
      body.transaction_id,
      body.status,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get('status/:tranId')
  async getPaymentStatus(@Req() req: any, @Param('tranId') tranId: string) {
    return this.paymentsService.getPaymentByTransactionId(tranId, req.user.id, req.user.role);
  }
}
