import { ConfigService } from '@nestjs/config';
import { ServiceUnavailableException } from '@nestjs/common';
import { CourierProvider } from '@boi-hat/shared-types';
import { MockCourierProvider } from './mock.provider';
import { PathaoCourierProvider } from './pathao.provider';
import { SteadfastCourierProvider } from './steadfast.provider';
import { RedxCourierProvider } from './redx.provider';
import { CouriersService } from '../couriers.service';

describe('MockCourierProvider & Production Guard', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.PATHAO_CLIENT_ID;
    delete process.env.STEADFAST_API_KEY;
    delete process.env.REDX_API_TOKEN;
    delete process.env.COURIER_PROVIDER;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  function createConfig(): ConfigService {
    return {
      get: jest.fn((key: string, defaultVal?: string) => process.env[key] ?? defaultVal),
    } as unknown as ConfigService;
  }

  it('allows MockCourierProvider when NODE_ENV != production', async () => {
    process.env.NODE_ENV = 'development';
    const mock = new MockCourierProvider(createConfig());

    expect(mock.isConfigured()).toBe(true);
    const parcel = await mock.createParcel({
      order_id: 'ord-1',
      courier_provider: CourierProvider.MOCK,
      recipient_name: 'Buyer',
      recipient_phone: '01700000000',
      recipient_address: 'Dhanmondi, Dhaka',
      recipient_city: 'Dhaka',
    });

    expect(parcel.tracking_id).toMatch(/^MOCK-/);
    expect(parcel.delivery_fee).toBe(60);
    expect(mock.verifyWebhook({ tracking_id: parcel.tracking_id, status: 'delivered' }, {})).toBe(
      true,
    );
  });

  it('blocks MockCourierProvider completely when NODE_ENV=production', async () => {
    process.env.NODE_ENV = 'production';
    const mock = new MockCourierProvider(createConfig());

    expect(mock.isConfigured()).toBe(false);
    await expect(
      mock.createParcel({
        order_id: 'ord-2',
        courier_provider: CourierProvider.MOCK,
        recipient_name: 'Buyer',
        recipient_phone: '01700000000',
        recipient_address: 'Dhanmondi, Dhaka',
      }),
    ).rejects.toThrow(ServiceUnavailableException);

    expect(mock.verifyWebhook({ tracking_id: 'MOCK-1', status: 'delivered' }, {})).toBe(false);
  });

  it('CouriersService uses mock adapter in dev when real courier is unconfigured, but never in production', async () => {
    const config = createConfig();
    const pathao = new PathaoCourierProvider(config);
    const steadfast = new SteadfastCourierProvider(config);
    const redx = new RedxCourierProvider(config);
    const mock = new MockCourierProvider(config);

    const mockCreateSpy = jest.spyOn(mock, 'createParcel');
    const ordersRepo = {
      getOrderById: jest.fn().mockResolvedValue({
        id: 'ord-12345678',
        seller_id: 'seller-1',
        order_status: 'pending',
        total_amount: 300,
      }),
      updateOrder: jest.fn().mockResolvedValue({}),
    } as any;
    const couriersRepo = {
      createCourierParcel: jest.fn().mockImplementation(async (dto, _order, providerResult) => ({
        id: 'parcel-1',
        order_id: dto.order_id,
        courier_provider: dto.courier_provider,
        tracking_id: providerResult.tracking_id,
        consignment_id: providerResult.consignment_id,
        delivery_fee: providerResult.delivery_fee,
      })),
    } as any;

    const service = new CouriersService(couriersRepo, ordersRepo, pathao, steadfast, redx, mock);

    // Non-production: falls back to mock adapter
    process.env.NODE_ENV = 'development';
    const devParcel = await service.createParcel('seller-1', {
      order_id: 'ord-12345678',
      courier_provider: CourierProvider.PATHAO,
      recipient_name: 'Buyer',
      recipient_phone: '01700000000',
      recipient_address: 'Dhaka',
    });
    expect(mockCreateSpy).toHaveBeenCalledTimes(1);
    expect(devParcel.tracking_id).toMatch(/^PT-DHK-/);

    // Production: mock adapter is strictly forbidden (explicit MOCK or unconfigured real provider)
    process.env.NODE_ENV = 'production';
    mockCreateSpy.mockClear();

    await expect(
      service.createParcel('seller-1', {
        order_id: 'ord-12345678',
        courier_provider: CourierProvider.MOCK,
        recipient_name: 'Buyer',
        recipient_phone: '01700000000',
        recipient_address: 'Dhaka',
      }),
    ).rejects.toThrow(ServiceUnavailableException);

    await expect(
      service.createParcel('seller-1', {
        order_id: 'ord-12345678',
        courier_provider: CourierProvider.PATHAO,
        recipient_name: 'Buyer',
        recipient_phone: '01700000000',
        recipient_address: 'Dhaka',
      }),
    ).rejects.toThrow(ServiceUnavailableException);

    expect(mockCreateSpy).not.toHaveBeenCalled();
  });
});
