import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { ICourierProvider, CourierCreationResult, ParsedWebhookEvent } from './courier.interface';
import { CreateParcelDto, CourierParcelStatus, CourierProvider } from '@boi-hat/shared-types';

function timingSafeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

@Injectable()
export class MockCourierProvider implements ICourierProvider {
  private readonly logger = new Logger(MockCourierProvider.name);

  constructor(private readonly config: ConfigService) {}

  private isProduction(): boolean {
    const env = (process.env.NODE_ENV ?? this.config.get<string>('NODE_ENV') ?? 'development')
      .trim()
      .toLowerCase();
    return env === 'production';
  }

  private assertNonProduction(): void {
    if (this.isProduction()) {
      throw new ServiceUnavailableException(
        'Mock courier adapter is disabled when NODE_ENV=production.',
      );
    }
  }

  isConfigured(): boolean {
    return !this.isProduction();
  }

  private getBaseFee(isDhaka: boolean): number {
    const dhaka = Number(process.env.DELIVERY_FEE_DHAKA || 60);
    const outside = Number(process.env.DELIVERY_FEE_OUTSIDE_DHAKA || 120);
    return isDhaka ? dhaka : outside;
  }

  private getPrefix(provider?: CourierProvider): string {
    switch (provider) {
      case CourierProvider.PATHAO:
        return 'PT-DHK';
      case CourierProvider.STEADFAST:
        return 'SF';
      case CourierProvider.REDX:
        return 'REDX';
      case CourierProvider.MOCK:
      default:
        return 'MOCK';
    }
  }

  async createParcel(dto: CreateParcelDto): Promise<CourierCreationResult> {
    this.assertNonProduction();

    const isDhaka = (dto.recipient_city || 'Dhaka').toLowerCase().includes('dhaka');
    const deliveryFee = this.getBaseFee(isDhaka);
    const prefix = this.getPrefix(dto.courier_provider);
    const trackingId = `${prefix}-${Date.now().toString().slice(-6)}${Math.floor(100 + Math.random() * 900)}`;
    const consignmentId = `CN-${prefix}-${Date.now()}`;

    this.logger.log(
      `[Courier Mock Adapter] Created simulated parcel (${dto.courier_provider || CourierProvider.MOCK}): ${trackingId}`,
    );

    return {
      consignment_id: consignmentId,
      tracking_id: trackingId,
      delivery_fee: deliveryFee,
    };
  }

  verifyWebhook(payload: any, headers?: Record<string, any>): boolean {
    if (this.isProduction() || !payload) return false;

    const secret = (
      process.env.MOCK_COURIER_WEBHOOK_SECRET ??
      this.config.get<string>('MOCK_COURIER_WEBHOOK_SECRET') ??
      ''
    ).trim();

    if (!secret) {
      // Non-production dev mode without an explicit secret configured
      return true;
    }

    if (!headers) return false;
    const rawSig =
      headers['x-mock-courier-signature'] ||
      headers['X-Mock-Courier-Signature'] ||
      headers['x-webhook-secret'];
    if (typeof rawSig !== 'string' || !rawSig.trim()) return false;

    const sig = rawSig.trim();
    const expectedHmac = crypto
      .createHmac('sha256', secret)
      .update(JSON.stringify(payload))
      .digest('hex');

    return timingSafeCompare(sig, expectedHmac) || timingSafeCompare(sig, secret);
  }

  parseWebhookEvent(payload: any): ParsedWebhookEvent {
    const trackingId =
      payload.tracking_id || payload.tracking_code || payload.consignment_id || payload.parcel_id;
    const eventName = (payload.event || payload.status || '').toLowerCase();

    let status = CourierParcelStatus.PENDING_PICKUP;
    if (eventName.includes('pickup') || eventName.includes('picked')) {
      status = CourierParcelStatus.PICKED_UP;
    } else if (eventName.includes('transit') || eventName.includes('hub')) {
      status = CourierParcelStatus.IN_TRANSIT;
    } else if (eventName.includes('out_for_delivery') || (eventName.includes('delivery') && !eventName.includes('delivered'))) {
      status = CourierParcelStatus.OUT_FOR_DELIVERY;
    } else if (eventName.includes('delivered') || eventName.includes('completed')) {
      status = CourierParcelStatus.DELIVERED;
    } else if (eventName.includes('return')) {
      status = CourierParcelStatus.RETURNED;
    } else if (eventName.includes('cancel')) {
      status = CourierParcelStatus.CANCELLED;
    }

    return {
      tracking_id: trackingId,
      status,
      location: payload.location || 'Mock Hub',
      notes: payload.notes || 'Mock courier webhook status update',
    };
  }
}
