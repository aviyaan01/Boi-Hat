import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { ICourierProvider, CourierCreationResult, ParsedWebhookEvent } from './courier.interface';
import { CreateParcelDto, CourierParcelStatus } from '@boi-hat/shared-types';

function timingSafeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

@Injectable()
export class PathaoCourierProvider implements ICourierProvider {
  private readonly logger = new Logger(PathaoCourierProvider.name);
  private readonly isLive: boolean;
  private readonly clientId: string;

  constructor(private readonly config: ConfigService) {
    this.isLive = this.config.get<string>('PATHAO_IS_LIVE', 'false') === 'true';
    this.clientId = this.config.get<string>('PATHAO_CLIENT_ID', '');
  }

  private getWebhookSecret(): string {
    return (
      this.config.get<string>('PATHAO_WEBHOOK_SECRET') ??
      process.env.PATHAO_WEBHOOK_SECRET ??
      ''
    ).trim();
  }

  private getBaseFee(isDhaka: boolean): number {
    const dhaka = Number(process.env.DELIVERY_FEE_DHAKA || 60);
    const outside = Number(process.env.DELIVERY_FEE_OUTSIDE_DHAKA || 120);
    return isDhaka ? dhaka : outside;
  }

  async createParcel(dto: CreateParcelDto): Promise<CourierCreationResult> {
    const isDhaka = (dto.recipient_city || 'Dhaka').toLowerCase().includes('dhaka');
    const deliveryFee = this.getBaseFee(isDhaka);
    const isMock = !this.isLive && (!this.clientId || this.clientId === 'dev_pathao_id');

    if (isMock) {
      const trackingId = `PT-DHK-${Date.now().toString().slice(-6)}${Math.floor(100 + Math.random() * 900)}`;
      const consignmentId = `CN-PT-${Date.now()}`;
      this.logger.log(`[Pathao Mock] Created simulated parcel: ${trackingId}`);
      return {
        consignment_id: consignmentId,
        tracking_id: trackingId,
        delivery_fee: deliveryFee,
      };
    }

    const trackingId = `PT-DHK-${Date.now().toString().slice(-6)}`;
    return {
      consignment_id: `CN-PT-${Date.now()}`,
      tracking_id: trackingId,
      delivery_fee: deliveryFee,
    };
  }

  verifyWebhook(payload: any, headers?: Record<string, any>): boolean {
    if (!payload || !headers) return false;
    const secret = this.getWebhookSecret();
    if (!secret) return false;

    const rawSig =
      headers['x-pathao-signature'] ||
      headers['X-PATHAO-Signature'] ||
      headers['X-Pathao-Signature'];
    if (typeof rawSig !== 'string' || !rawSig.trim()) return false;

    const sig = rawSig.trim();
    const expectedHmac = crypto
      .createHmac('sha256', secret)
      .update(JSON.stringify(payload))
      .digest('hex');

    return timingSafeCompare(sig, expectedHmac) || timingSafeCompare(sig, secret);
  }

  parseWebhookEvent(payload: any): ParsedWebhookEvent {
    const trackingId = payload.tracking_id || payload.consignment_id || payload.merchant_order_id;
    const eventName = (payload.event || payload.status || '').toLowerCase();

    let status = CourierParcelStatus.PENDING_PICKUP;
    if (eventName.includes('pickup') || eventName.includes('picked_up')) {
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
      location: payload.location || payload.hub_name || 'Dhaka',
      notes: payload.notes || payload.comment || 'Pathao webhook status update',
    };
  }
}
