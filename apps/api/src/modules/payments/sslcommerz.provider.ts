import { Injectable, Logger, BadGatewayException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface PaymentInitParams {
  transactionId: string;
  amount: number;
  currency?: string;
  orderId?: string;
  bookId?: string;
  adPackage?: string;
  customerName: string;
  customerPhone?: string;
  customerEmail?: string;
  productName: string;
  category: string;
}

export interface PaymentInitResult {
  gatewayUrl: string;
  sessionKey: string;
  transactionId: string;
}

export interface SslCommerzValidationResponse {
  status: string;
  tran_id: string;
  val_id: string;
  amount: string | number;
  currency: string;
  currency_amount?: string | number;
  card_type?: string;
  bank_tran_id?: string;
  [key: string]: any;
}

@Injectable()
export class SslCommerzProvider {
  private readonly logger = new Logger(SslCommerzProvider.name);

  constructor(private readonly config: ConfigService) {}

  private getStoreId(): string {
    return (this.config.get<string>('SSLCZ_STORE_ID') ?? process.env.SSLCZ_STORE_ID ?? '').trim();
  }

  private getStorePassword(): string {
    return (
      this.config.get<string>('SSLCZ_STORE_PASSWORD') ??
      process.env.SSLCZ_STORE_PASSWORD ??
      ''
    ).trim();
  }

  /**
   * Sandbox vs live mode is controlled strictly by SSLCZ_IS_LIVE only.
   */
  isLiveMode(): boolean {
    const val = (
      this.config.get<string>('SSLCZ_IS_LIVE') ??
      process.env.SSLCZ_IS_LIVE ??
      'false'
    )
      .trim()
      .toLowerCase();
    return val === 'true';
  }

  /**
   * Returns the SSLCommerz API base URL, switched by SSLCZ_IS_LIVE only.
   */
  getSslBaseUrl(): string {
    return this.isLiveMode()
      ? 'https://securepay.sslcommerz.com'
      : 'https://sandbox.sslcommerz.com';
  }

  private getApiBaseUrl(): string {
    const raw =
      this.config.get<string>('API_PUBLIC_URL') ??
      process.env.API_PUBLIC_URL ??
      this.config.get<string>('API_BASE_URL') ??
      process.env.API_BASE_URL ??
      'http://localhost:4000';
    return raw.trim().replace(/\/+$/, '');
  }

  /**
   * Returns the whitelisted frontend origin from environment variables.
   * Never trusts any client-supplied redirect_url.
   */
  getWhitelistedFrontendOrigin(): string {
    const rawAllowed =
      this.config.get<string>('ALLOWED_REDIRECT_ORIGINS') ??
      process.env.ALLOWED_REDIRECT_ORIGINS ??
      '';
    const configuredPrimary =
      this.config.get<string>('FRONTEND_URL') ??
      process.env.FRONTEND_URL ??
      this.config.get<string>('WEB_URL') ??
      process.env.WEB_URL ??
      'http://localhost:3000';

    const whitelist = [
      ...rawAllowed
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      configuredPrimary.trim(),
    ]
      .map((u) => {
        try {
          const parsed = new URL(u);
          if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            return parsed.origin;
          }
          return null;
        } catch {
          return null;
        }
      })
      .filter((o): o is string => Boolean(o));

    return whitelist[0] || 'http://localhost:3000';
  }

  buildSafeFrontendRedirectUrl(
    status: 'success' | 'failed' | 'cancelled',
    tranId?: string,
  ): string {
    const origin = this.getWhitelistedFrontendOrigin();
    const safeTranId = encodeURIComponent(String(tranId || ''));
    return `${origin}/orders?payment=${status}&tran_id=${safeTranId}`;
  }

  async initPayment(params: PaymentInitParams): Promise<PaymentInitResult> {
    const isProduction = (this.config.get<string>('NODE_ENV') ?? process.env.NODE_ENV) === 'production';
    const storeId = this.getStoreId();
    const storePassword = this.getStorePassword();
    const hasRealCredentials =
      Boolean(storeId && storePassword) &&
      storeId !== 'boihat_dev' &&
      storeId !== 'test_store';

    if (!hasRealCredentials) {
      if (isProduction) {
        throw new ServiceUnavailableException(
          'SSLCommerz credentials (SSLCZ_STORE_ID, SSLCZ_STORE_PASSWORD) are required in production.',
        );
      }

      const sessionKey = `SSL-SESSION-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
      const origin = this.getWhitelistedFrontendOrigin();
      const mockGatewayUrl =
        `${origin}/payments/mock-gateway` +
        `?tran_id=${encodeURIComponent(params.transactionId)}` +
        `&amount=${encodeURIComponent(String(params.amount))}` +
        `&order_id=${encodeURIComponent(params.orderId || '')}` +
        `&book_id=${encodeURIComponent(params.bookId || '')}` +
        `&ad_package=${encodeURIComponent(params.adPackage || '')}`;

      this.logger.log(`[SSLCommerz Dev Mock] Generated local gateway URL for ${params.transactionId}`);
      return {
        gatewayUrl: mockGatewayUrl,
        sessionKey,
        transactionId: params.transactionId,
      };
    }

    // Real SSLCommerz Session Creation API (v4)
    const apiBase = this.getApiBaseUrl();
    const form = new URLSearchParams({
      store_id: storeId,
      store_passwd: storePassword,
      total_amount: String(params.amount),
      currency: params.currency || 'BDT',
      tran_id: params.transactionId,
      success_url: `${apiBase}/payments/sslcommerz/success`,
      fail_url: `${apiBase}/payments/sslcommerz/fail`,
      cancel_url: `${apiBase}/payments/sslcommerz/cancel`,
      ipn_url: `${apiBase}/payments/sslcommerz/ipn`,
      cus_name: params.customerName || 'Boi-Hat Customer',
      cus_email: params.customerEmail || 'customer@boihat.com',
      cus_phone: params.customerPhone || '01700000000',
      cus_add1: 'Dhaka',
      cus_city: 'Dhaka',
      cus_country: 'Bangladesh',
      shipping_method: 'NO',
      product_name: params.productName,
      product_category: params.category,
      product_profile: 'general',
    });

    const endpoint = `${this.getSslBaseUrl()}/gwprocess/v4/api.php`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });

    if (!response.ok) {
      throw new BadGatewayException(`SSLCommerz session init failed with HTTP ${response.status}`);
    }

    const data = (await response.json()) as any;
    if (data?.status !== 'SUCCESS' || !data?.GatewayPageURL) {
      throw new BadGatewayException(
        data?.failedreason || 'SSLCommerz failed to create a payment session',
      );
    }

    return {
      gatewayUrl: data.GatewayPageURL,
      sessionKey: data.sessionkey || '',
      transactionId: params.transactionId,
    };
  }

  /**
   * Calls SSLCommerz Order Validation API server-side using val_id.
   * Never trusts status or amount reported by the client.
   */
  async validateOrder(valId: string): Promise<SslCommerzValidationResponse> {
    const storeId = this.getStoreId();
    const storePassword = this.getStorePassword();

    if (!storeId || !storePassword) {
      throw new ServiceUnavailableException(
        'SSLCommerz credentials (SSLCZ_STORE_ID, SSLCZ_STORE_PASSWORD) are not configured for server-side validation.',
      );
    }

    const url =
      `${this.getSslBaseUrl()}/validator/api/validationserverAPI.php` +
      `?val_id=${encodeURIComponent(valId)}` +
      `&store_id=${encodeURIComponent(storeId)}` +
      `&store_passwd=${encodeURIComponent(storePassword)}` +
      `&format=json`;

    const response = await fetch(url, { method: 'GET' });
    if (!response.ok) {
      throw new BadGatewayException(
        `SSLCommerz validation API returned HTTP ${response.status}`,
      );
    }

    return (await response.json()) as SslCommerzValidationResponse;
  }
}
