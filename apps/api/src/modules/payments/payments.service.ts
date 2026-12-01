import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { PaymentsRepository } from './payments.repository';
import { OrdersRepository } from '../orders/orders.repository';
import { BooksRepository } from '../books/books.repository';
import { UsersRepository } from '../users/users.repository';
import { AdsRepository } from '../ads/ads.repository';
import { SslCommerzProvider } from './sslcommerz.provider';
import { PaymentInitResponse } from '@boi-hat/shared-types';
import { InitPaymentDto } from './dto/payments.dto';

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly usersRepo: UsersRepository,
    private readonly adsRepo: AdsRepository,
    private readonly paymentsRepo: PaymentsRepository,
    private readonly ordersRepo: OrdersRepository,
    private readonly booksRepo: BooksRepository,
    private readonly sslCommerz: SslCommerzProvider,
  ) {}

  async initPayment(userId: string, dto: InitPaymentDto): Promise<PaymentInitResponse> {
    const user = await this.usersRepo.getUserById(userId);
    if (!user) throw new NotFoundException('ব্যবহারকারী পাওয়া যায়নি');

    // Compute amount strictly on the server from the Order or Ad Package.
    // Any client-supplied dto.amount or dto.redirect_url is completely ignored.
    let computedAmount = 0;
    let productName = 'Boi-Hat Service';

    if (dto.order_id) {
      const order = await this.ordersRepo.getOrderById(dto.order_id);
      if (!order) {
        throw new NotFoundException('অর্ডারটি পাওয়া যায়নি');
      }
      if (order.buyer_id !== userId) {
        throw new ForbiddenException('আপনি এই অর্ডারের মালিক নন');
      }
      computedAmount = Number(order.total_amount);
      productName = `Order #${dto.order_id.slice(0, 8)}`;
    } else if (dto.book_id && dto.ad_package) {
      const book = await this.booksRepo.getBookById(dto.book_id);
      if (!book) {
        throw new NotFoundException('বইটি পাওয়া যায়নি');
      }
      if (book.seller_id !== userId) {
        throw new ForbiddenException('শুধুমাত্র বইটির বিক্রেতা বিজ্ঞাপন বুস্ট করতে পারবেন');
      }
      const pkg = await this.adsRepo.getAdPackage(dto.ad_package);
      if (!pkg) {
        throw new BadRequestException('অবৈধ বিজ্ঞাপন প্যাকেজ');
      }
      computedAmount = Number(pkg.price);
      productName = `Boost Ad: ${dto.ad_package}`;
    } else {
      throw new BadRequestException('order_id অথবা book_id + ad_package প্রদান করা আবশ্যক');
    }

    if (!Number.isFinite(computedAmount) || computedAmount <= 0) {
      throw new BadRequestException('পেমেন্টের পরিমাণ সঠিক নয়');
    }

    const currency = 'BDT';
    const transactionId = `BH-TXN-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

    // 1. Create pending payment record with owner and currency
    const payment = await this.paymentsRepo.createPaymentRecord({
      user_id: userId,
      order_id: dto.order_id,
      book_id: dto.book_id,
      ad_package: dto.ad_package,
      amount: computedAmount,
      currency,
      provider: 'sslcommerz',
      provider_transaction_id: transactionId,
      status: 'pending',
    });

    // 2. Initialize provider session
    const providerResult = await this.sslCommerz.initPayment({
      transactionId,
      amount: computedAmount,
      currency,
      orderId: dto.order_id,
      bookId: dto.book_id,
      adPackage: dto.ad_package,
      customerName: user.name || 'Boi-Hat Customer',
      customerPhone: user.phone || undefined,
      customerEmail: user.email || undefined,
      productName,
      category: 'Books & Marketplace Services',
    });

    return {
      payment_id: payment.id,
      transaction_id: transactionId,
      gateway_url: providerResult.gatewayUrl,
      amount: computedAmount,
    };
  }

  /**
   * Server-side SSLCommerz IPN / Success validation.
   * Never trusts client-supplied status; always calls SSLCommerz Order Validation API
   * with val_id and verifies tran_id, amount, and currency against our DB record.
   * Idempotent: already-paid transactions return early without double-processing.
   */
  async handleWebhook(payload: any) {
    this.logger.log(`Received SSLCommerz IPN / callback for tran_id: ${payload?.tran_id}`);

    if (!payload || !payload.tran_id || !payload.val_id) {
      throw new BadRequestException('অবৈধ পেমেন্ট ভেরিফিকেশন পে-লোড (tran_id এবং val_id আবশ্যক)');
    }

    const payment = await this.paymentsRepo.getPaymentByTransactionId(payload.tran_id);
    if (!payment) {
      throw new NotFoundException(`লেনদেন আইডি ${payload.tran_id} পাওয়া যায়নি`);
    }

    // Idempotent short-circuit if already verified and paid
    if (payment.status === 'paid') {
      return {
        success: true,
        transaction_id: payment.provider_transaction_id,
        status: 'paid',
      };
    }

    // Call SSLCommerz Order Validation API server-side
    const validation = await this.sslCommerz.validateOrder(String(payload.val_id));

    const validStatuses = new Set(['VALID', 'VALIDATED']);
    const isStatusValid = validStatuses.has(String(validation?.status || '').toUpperCase());
    const isTranIdMatch = validation?.tran_id === payment.provider_transaction_id;
    const validatedAmount = Number(validation?.amount);
    const expectedAmount = Number(payment.amount);
    const isAmountMatch =
      Number.isFinite(validatedAmount) && Math.abs(validatedAmount - expectedAmount) < 0.01;
    const expectedCurrency = String(payment.currency || 'BDT').toUpperCase();
    const validatedCurrency = String(validation?.currency || '').toUpperCase();
    const isCurrencyMatch = validatedCurrency === expectedCurrency;

    if (!isStatusValid || !isTranIdMatch || !isAmountMatch || !isCurrencyMatch) {
      this.logger.warn(
        `SSLCommerz server-side validation failed for ${payment.provider_transaction_id}: ` +
          `status=${validation?.status}, tran_id=${validation?.tran_id}, ` +
          `amount=${validation?.amount}/${expectedAmount}, currency=${validatedCurrency}/${expectedCurrency}`,
      );
      throw new BadRequestException('পেমেন্ট ভেরিফিকেশন ব্যর্থ হয়েছে');
    }

    const updated = await this.paymentsRepo.updatePaymentStatus(payment.id, 'paid', validation);

    return {
      success: true,
      transaction_id: payment.provider_transaction_id,
      status: updated?.status,
    };
  }

  async handleFailureOrCancel(
    tranId: string | undefined,
    status: 'failed' | 'cancelled',
    payload?: any,
  ) {
    if (!tranId) {
      return { success: false, status };
    }
    const payment = await this.paymentsRepo.getPaymentByTransactionId(tranId);
    if (!payment || payment.status === 'paid') {
      return { success: payment?.status === 'paid', transaction_id: tranId, status: payment?.status || status };
    }
    const updated = await this.paymentsRepo.updatePaymentStatus(payment.id, status, payload);
    return {
      success: false,
      transaction_id: tranId,
      status: updated?.status || status,
    };
  }

  async handleMockComplete(
    userId: string,
    transactionId: string,
    status: 'paid' | 'failed' | 'cancelled',
  ) {
    if (process.env.NODE_ENV === 'production') {
      throw new NotFoundException('Endpoint not available');
    }

    const payment = await this.paymentsRepo.getPaymentByTransactionId(transactionId);
    if (!payment) {
      throw new NotFoundException('লেনদেন পাওয়া যায়নি');
    }

    if (payment.user_id !== userId) {
      throw new ForbiddenException('আপনি এই লেনদেনের মালিক নন');
    }

    const mockPayload = {
      tran_id: transactionId,
      val_id: `MOCK-VAL-${Date.now()}`,
      amount: payment.amount,
      currency: payment.currency || 'BDT',
      card_type: 'bKash-Mock',
      status: status === 'paid' ? 'VALID' : 'FAILED',
      bank_tran_id: `BANK-${Date.now()}`,
      tran_date: new Date().toISOString(),
    };

    const updated = await this.paymentsRepo.updatePaymentStatus(payment.id, status, mockPayload);
    return {
      success: status === 'paid',
      payment: updated,
    };
  }

  async getPaymentByTransactionId(tranId: string, userId: string, userRole?: string) {
    const payment = await this.paymentsRepo.getPaymentByTransactionId(tranId);
    if (!payment) throw new NotFoundException('পেমেন্ট পাওয়া যায়নি');
    if (payment.user_id !== userId && userRole !== 'admin') {
      throw new ForbiddenException('আপনি এই পেমেন্ট তথ্য দেখার অনুমতিপ্রাপ্ত নন');
    }
    return payment;
  }

  buildSafeRedirectUrl(status: 'success' | 'failed' | 'cancelled', tranId?: string): string {
    return this.sslCommerz.buildSafeFrontendRedirectUrl(status, tranId);
  }
}
