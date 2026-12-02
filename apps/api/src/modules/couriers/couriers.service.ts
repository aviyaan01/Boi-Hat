import {
  Injectable,
  BadRequestException,
  NotFoundException,
  UnauthorizedException,
  ServiceUnavailableException,
  Logger,
} from '@nestjs/common';
import { CouriersRepository } from './couriers.repository';
import { OrdersRepository } from '../orders/orders.repository';
import { PathaoCourierProvider } from './providers/pathao.provider';
import { SteadfastCourierProvider } from './providers/steadfast.provider';
import { RedxCourierProvider } from './providers/redx.provider';
import { MockCourierProvider } from './providers/mock.provider';
import { ICourierProvider } from './providers/courier.interface';
import {
  CourierProvider,
  CourierParcelStatus,
  CreateParcelDto,
  OrderStatus,
  WeightBucket,
} from '@boi-hat/shared-types';

@Injectable()
export class CouriersService {
  private readonly logger = new Logger(CouriersService.name);

  constructor(
    private readonly couriersRepo: CouriersRepository,
    private readonly ordersRepo: OrdersRepository,
    private readonly pathao: PathaoCourierProvider,
    private readonly steadfast: SteadfastCourierProvider,
    private readonly redx: RedxCourierProvider,
    private readonly mock: MockCourierProvider,
  ) {}

  private isProduction(): boolean {
    return (process.env.NODE_ENV || 'development').trim().toLowerCase() === 'production';
  }

  private getProvider(provider: CourierProvider = CourierProvider.PATHAO): ICourierProvider {
    switch (provider) {
      case CourierProvider.MOCK:
        if (this.isProduction()) {
          throw new ServiceUnavailableException(
            'Mock courier adapter is disabled when NODE_ENV=production.',
          );
        }
        return this.mock;
      case CourierProvider.STEADFAST:
        return this.steadfast;
      case CourierProvider.REDX:
        return this.redx;
      case CourierProvider.PATHAO:
      default:
        return this.pathao;
    }
  }

  private resolveBookingProvider(providerType: CourierProvider): ICourierProvider {
    if (providerType === CourierProvider.MOCK) {
      if (this.isProduction()) {
        throw new ServiceUnavailableException(
          'Mock courier adapter is disabled when NODE_ENV=production.',
        );
      }
      return this.mock;
    }

    const realProvider = this.getProvider(providerType);
    if (realProvider.isConfigured && !realProvider.isConfigured()) {
      if (!this.isProduction()) {
        this.logger.log(
          `[Courier] ${providerType} credentials not set in non-production; using mock courier adapter.`,
        );
        return this.mock;
      }
      // In production, never fall back to mock; let the real provider fail fast.
    }

    return realProvider;
  }

  async createParcel(sellerId: string, dto: CreateParcelDto) {
    const order = await this.ordersRepo.getOrderById(dto.order_id);
    if (!order) throw new NotFoundException('অর্ডারটি পাওয়া যায়নি');

    // Only seller or admin can book courier for an order
    if (order.seller_id !== sellerId) {
      throw new BadRequestException('শুধুমাত্র বিক্রেতা এই অর্ডারের জন্য কুরিয়ার বুক করতে পারবেন');
    }

    const envDefault = (process.env.COURIER_PROVIDER || '').trim().toLowerCase() as CourierProvider;
    const providerType = dto.courier_provider || envDefault || CourierProvider.PATHAO;
    const provider = this.resolveBookingProvider(providerType);

    // 1. Call provider API (or mock adapter when NODE_ENV != production)
    const providerResult = await provider.createParcel({
      ...dto,
      courier_provider: providerType,
    });

    // 2. Persist parcel and update order in Prisma
    const parcel = await this.couriersRepo.createCourierParcel(
      {
        ...dto,
        courier_provider: providerType,
      },
      order,
      providerResult,
    );

    await this.ordersRepo.updateOrder(order.id, {
      courier_provider: providerType,
      courier_tracking_id: parcel.tracking_id,
      ...(order.order_status === OrderStatus.PENDING
        ? { order_status: OrderStatus.CONFIRMED }
        : {}),
    });

    this.logger.log(
      `[Courier] Parcel booked for order #${order.id.slice(0, 8)} via ${providerType.toUpperCase()}: ${parcel.tracking_id}`,
    );

    return parcel;
  }

  async getParcelTracking(trackingId: string) {
    const parcel = await this.couriersRepo.getCourierParcelByTrackingId(trackingId);
    if (!parcel) throw new NotFoundException('ট্র্যাকিং আইডি পাওয়া যায়নি');
    return parcel;
  }

  async getParcelByOrderId(orderId: string) {
    const parcel = await this.couriersRepo.getCourierParcelByOrderId(orderId);
    return parcel;
  }

  private async syncOrderFromParcelStatus(
    orderId: string,
    trackingId: string,
    status: CourierParcelStatus,
  ) {
    const order = await this.ordersRepo.getOrderById(orderId);
    if (!order) return;

    if (
      status === CourierParcelStatus.PICKED_UP ||
      status === CourierParcelStatus.IN_TRANSIT ||
      status === CourierParcelStatus.OUT_FOR_DELIVERY
    ) {
      if (
        order.order_status === OrderStatus.PENDING ||
        order.order_status === OrderStatus.CONFIRMED
      ) {
        await this.ordersRepo.updateOrderStatus(order.id, OrderStatus.SHIPPED, trackingId);
      }
    } else if (status === CourierParcelStatus.DELIVERED) {
      await this.ordersRepo.updateOrderStatus(order.id, OrderStatus.DELIVERED, trackingId, {
        verifiedSource: 'courier_webhook',
      });
    }
  }

  async handleWebhook(providerName: string, payload: any, headers?: any) {
    this.logger.log(`Received courier webhook from ${providerName}`);

    const providerType = providerName.toLowerCase() as CourierProvider;
    const provider = this.getProvider(providerType);

    const isValid = provider.verifyWebhook(payload, headers);
    if (!isValid) {
      throw new UnauthorizedException('অবৈধ কুরিয়ার সিগনেচার');
    }

    const event = provider.parseWebhookEvent(payload);
    if (!event || !event.tracking_id) {
      throw new BadRequestException('ওয়েবহুকে ট্র্যাকিং আইডি অনুপস্থিত');
    }

    const updated = await this.couriersRepo.updateCourierParcelStatus(
      event.tracking_id,
      event.status as CourierParcelStatus,
      event.location,
      event.notes,
    );

    if (!updated) {
      throw new NotFoundException(`পার্সেল ${event.tracking_id} পাওয়া যায়নি`);
    }

    await this.syncOrderFromParcelStatus(
      updated.order_id,
      event.tracking_id,
      event.status as CourierParcelStatus,
    );

    return {
      success: true,
      tracking_id: event.tracking_id,
      status: updated.status,
    };
  }

  async simulateCourierEvent(
    trackingId: string,
    status: CourierParcelStatus,
    location?: string,
    notes?: string,
  ) {
    const parcel = await this.couriersRepo.getCourierParcelByTrackingId(trackingId);
    if (!parcel) throw new NotFoundException('পার্সেল পাওয়া যায়নি');

    const updated = await this.couriersRepo.updateCourierParcelStatus(trackingId, status, location, notes);
    if (updated) {
      await this.syncOrderFromParcelStatus(updated.order_id, trackingId, status);
    }
    return {
      success: true,
      parcel: updated,
    };
  }

  estimateDeliveryFee(
    city?: string,
    weightBucket?: WeightBucket,
    provider?: CourierProvider,
  ) {
    return this.ordersRepo.calculateDeliveryFee(city, weightBucket, provider);
  }
}

