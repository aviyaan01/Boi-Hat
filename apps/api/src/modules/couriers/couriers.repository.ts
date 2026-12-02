import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { calculateDeliveryFee } from '../orders/orders.repository';
import {
  CourierParcelStatus,
  CourierProvider,
  CreateParcelDto,
  PaymentStatus,
} from '@boi-hat/shared-types';
import { CourierCreationResult } from './providers/courier.interface';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class CouriersRepository {
  constructor(private readonly prisma: PrismaService) {}

  private formatParcel(p: any) {
    return {
      ...p,
      timeline: Array.isArray(p.timeline) ? p.timeline : [],
      created_at: p.created_at instanceof Date ? p.created_at.toISOString() : p.created_at,
      updated_at: p.updated_at instanceof Date ? p.updated_at.toISOString() : p.updated_at,
    };
  }

  async createCourierParcel(
    data: CreateParcelDto,
    order?: any,
    providerResult?: CourierCreationResult,
  ) {
    const orderId = order?.id || data.order_id;
    const provider = data.courier_provider || CourierProvider.PATHAO;
    const prefix =
      provider === CourierProvider.PATHAO
        ? 'PT-DHK'
        : provider === CourierProvider.STEADFAST
        ? 'SF'
        : provider === CourierProvider.REDX
        ? 'REDX'
        : 'MOCK';
    const trackingId =
      providerResult?.tracking_id ||
      `${prefix}-${Date.now().toString().slice(-6)}${Math.floor(100 + Math.random() * 900)}`;
    const consignmentId =
      providerResult?.consignment_id || `CN-${provider.toUpperCase()}-${uuidv4().slice(0, 8)}`;

    const estimate = calculateDeliveryFee(data.recipient_city, data.item_weight, provider);
    const now = new Date().toISOString();

    const initialTimeline = [
      {
        status: CourierParcelStatus.PENDING_PICKUP,
        title_bn: 'পার্সেল বুকিং গ্রহণ করা হয়েছে',
        title_en: 'Parcel Booking Created',
        description: `অর্ডার #${orderId.slice(0, 8)} এর জন্য ${provider.toUpperCase()} কুরিয়ারে বুকিং তৈরি হয়েছে।`,
        timestamp: now,
        location: 'Dhaka Hub',
      },
    ];

    const parcel = await this.prisma.courierParcel.create({
      data: {
        order_id: orderId,
        courier_provider: provider,
        consignment_id: consignmentId,
        tracking_id: trackingId,
        status: CourierParcelStatus.PENDING_PICKUP,
        delivery_fee: providerResult?.delivery_fee ?? estimate.delivery_fee,
        amount_to_collect:
          data.amount_to_collect !== undefined
            ? Math.round(data.amount_to_collect)
            : order?.payment_status === PaymentStatus.PAID
            ? 0
            : Math.round(order?.total_amount ?? 0),
        recipient_name: data.recipient_name,
        recipient_phone: data.recipient_phone || '',
        recipient_address: data.recipient_address,
        recipient_city: data.recipient_city || 'Dhaka',
        recipient_area: data.recipient_area || null,
        timeline: initialTimeline as any,
      },
    });

    return this.formatParcel(parcel);
  }

  async getCourierParcelByTrackingId(trackingId: string) {
    const parcel = await this.prisma.courierParcel.findUnique({
      where: { tracking_id: trackingId },
    });
    return parcel ? this.formatParcel(parcel) : null;
  }

  async getCourierParcelByOrderId(orderId: string) {
    const parcel = await this.prisma.courierParcel.findFirst({
      where: { order_id: orderId },
      orderBy: { created_at: 'desc' },
    });
    return parcel ? this.formatParcel(parcel) : null;
  }

  async updateCourierParcelStatus(
    trackingId: string,
    status: CourierParcelStatus,
    location?: string,
    description?: string,
  ) {
    const existing = await this.prisma.courierParcel.findUnique({
      where: { tracking_id: trackingId },
    });
    if (!existing) return null;

    const statusTitleMap: Record<
      CourierParcelStatus,
      { bn: string; en: string; defaultDesc: string }
    > = {
      [CourierParcelStatus.PENDING_PICKUP]: {
        bn: 'পিকআপের অপেক্ষায়',
        en: 'Pending Pickup',
        defaultDesc: 'রাইডার বিক্রেতার ঠিকানা থেকে পার্সেল সংগ্রহের পথে রয়েছে।',
      },
      [CourierParcelStatus.PICKED_UP]: {
        bn: 'রাইডার পার্সেল সংগ্রহ করেছে',
        en: 'Picked Up by Rider',
        defaultDesc: 'পার্সেল সফলভাবে সংগ্রহ করা হয়েছে এবং হাবে পাঠানো হচ্ছে।',
      },
      [CourierParcelStatus.IN_TRANSIT]: {
        bn: 'পার্সেল পরিবহনে রয়েছে',
        en: 'In Transit',
        defaultDesc: 'পার্সেলটি আঞ্চলিক সর্টিং হাবের দিকে স্থানান্তরিত হচ্ছে।',
      },
      [CourierParcelStatus.OUT_FOR_DELIVERY]: {
        bn: 'ডেলিভারির জন্য বের হয়েছে',
        en: 'Out for Delivery',
        defaultDesc: 'ডেলিভারি রাইডার ক্রেতার ঠিকানায় রওনা দিয়েছেন।',
      },
      [CourierParcelStatus.DELIVERED]: {
        bn: 'পার্সেল ডেলিভারি সম্পন্ন',
        en: 'Delivered',
        defaultDesc:
          'ক্রেতা সফলভাবে বইটি গ্রহণ করেছেন। বায়ার প্রোটেকশন ৪৮ ঘণ্টা গণনা শুরু হয়েছে।',
      },
      [CourierParcelStatus.RETURNED]: {
        bn: 'পার্সেল রিটার্ন করা হয়েছে',
        en: 'Returned',
        defaultDesc: 'অনিবার্য কারণে পার্সেলটি বিক্রেতার কাছে ফেরত পাঠানো হচ্ছে।',
      },
      [CourierParcelStatus.CANCELLED]: {
        bn: 'বুকিং বাতিল করা হয়েছে',
        en: 'Cancelled',
        defaultDesc: 'কুরিয়ার বুকিং বাতিল করা হয়েছে।',
      },
    };

    const info = statusTitleMap[status] || {
      bn: status,
      en: status,
      defaultDesc: 'স্ট্যাটাস আপডেট করা হয়েছে',
    };

    const now = new Date().toISOString();
    const timeline = Array.isArray(existing.timeline) ? [...(existing.timeline as any[])] : [];
    timeline.push({
      status,
      title_bn: info.bn,
      title_en: info.en,
      description: description || info.defaultDesc,
      timestamp: now,
      location: location || existing.recipient_city,
    });

    const updated = await this.prisma.courierParcel.update({
      where: { id: existing.id },
      data: {
        status,
        timeline: timeline as any,
      },
    });

    return this.formatParcel(updated);
  }
}
