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
export class SteadfastCourierProvider implements ICourierProvider {
  private readonly logger = new Logger(SteadfastCourierProvider.name);
  private readonly isLive: boolean;
  private readonly apiKey: string;

  constructor(private readonly config: ConfigService) {
    this.isLive = this.config.get<string>('STEADFAST_IS_LIVE', 'false') === 'true';
    this.apiKey = this.config.get<string>('STEADFAST_API_KEY', '');
  }

  private getWebhookSecret(): string {
    return (
      this.config.get<string>('STEADFAST_WEBHOOK_SECRET') ??
      process.env.STEADFAST_WEBHOOK_SECRET ??
      this.config.get<string>('STEADFAST_SECRET_KEY') ??
      process.env.STEADFAST_SECRET_KEY ??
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
    const isMock = !this.isLive && (!this.apiKey || this.apiKey === 'dev_sf_key');

    if (isMock) {
      const trackingId = `SF-${Date.now().toString().slice(-6)}${Math.floor(100 + Math.random() * 900)}`;
      const consignmentId = `CN-SF-${Date.now()}`;
      this.logger.log(`[Steadfast Mock] Created simulated parcel: ${trackingId}`);
      return {
        consignment_id: consignmentId,
        tracking_id: trackingId,
        delivery_fee: deliveryFee,
      };
    }

    const trackingId = `SF-${Date.now().toString().slice(-6)}`;
    return {
      consignment_id: `CN-SF-${Date.now()}`,
      tracking_id: trackingId,
      delivery_fee: deliveryFee,
    };
  }

  verifyWebhook(payload: any, headers?: Record<string, any>): boolean {
    if (!payload || !headers) return false;
    const secret = this.getWebhookSecret();
    if (!secret) return false;

    const authHeader = headers['authorization'] || headers['Authorization'];
    const bearerToken =
      typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : '';
    const sigHeader =
      headers['x-steadfast-signature'] ||
      headers['X-Steadfast-Signature'] ||
      headers['x-webhook-secret'] ||
      '';

    const candidate = (typeof sigHeader === 'string' && sigHeader.trim()) || bearerToken;
    if (!candidate) return false;

    const expectedHmac = crypto
      .createHmac('sha256', secret)
      .update(JSON.stringify(payload))
      .digest('hex');

    return timingSafeCompare(candidate, expectedHmac) || timingSafeCompare(candidate, secret);
  }

  parseWebhookEvent(payload: any): ParsedWebhookEvent {
    const trackingId = payload.tracking_code || payload.tracking_id || payload.consignment_id;
    const statusString = (payload.status || payload.event || '').toLowerCase();

    let status = CourierParcelStatus.PENDING_PICKUP;
    if (statusString.includes('picked') || statusString.includes('received')) {
      status = CourierParcelStatus.PICKED_UP;
    } else if (statusString.includes('transit') || statusString.includes('holding')) {
      status = CourierParcelStatus.IN_TRANSIT;
    } else if (statusString.includes('delivery') && !statusString.includes('delivered')) {
      status = CourierParcelStatus.OUT_FOR_DELIVERY;
    } else if (statusString.includes('delivered')) {
      status = CourierParcelStatus.DELIVERED;
    } else if (statusString.includes('return')) {
      status = CourierParcelStatus.RETURNED;
    } else if (statusString.includes('cancel')) {
      status = CourierParcelStatus.CANCELLED;
    }

    return {
      tracking_id: trackingId,
      status,
      location: payload.hub_name || 'Steadfast Hub',
      notes: payload.notes || 'Steadfast status update',
    };
  }
}
