import { ConfigService } from '@nestjs/config';
import { ServiceUnavailableException } from '@nestjs/common';
import { SslCommerzProvider } from './sslcommerz.provider';

describe('SslCommerzProvider', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.SSLCZ_STORE_ID;
    delete process.env.SSLCZ_STORE_PASSWORD;
    delete process.env.SSLCZ_IS_LIVE;
  });

  afterAll(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
  });

  function createProvider(overrides: Record<string, string | undefined> = {}) {
    const config = {
      get: jest.fn((key: string) => overrides[key]),
    } as unknown as ConfigService;
    return new SslCommerzProvider(config);
  }

  it('switches sandbox vs live base URL strictly by SSLCZ_IS_LIVE only (independent of NODE_ENV)', () => {
    // NODE_ENV=production + SSLCZ_IS_LIVE=false -> sandbox URL
    process.env.NODE_ENV = 'production';
    process.env.SSLCZ_IS_LIVE = 'false';
    const prodSandbox = createProvider({ NODE_ENV: 'production', SSLCZ_IS_LIVE: 'false' });
    expect(prodSandbox.isLiveMode()).toBe(false);
    expect(prodSandbox.getSslBaseUrl()).toBe('https://sandbox.sslcommerz.com');

    // NODE_ENV=development + SSLCZ_IS_LIVE=true -> live URL
    process.env.NODE_ENV = 'development';
    process.env.SSLCZ_IS_LIVE = 'true';
    const devLive = createProvider({ NODE_ENV: 'development', SSLCZ_IS_LIVE: 'true' });
    expect(devLive.isLiveMode()).toBe(true);
    expect(devLive.getSslBaseUrl()).toBe('https://securepay.sslcommerz.com');
  });

  it('uses SSLCZ_STORE_ID, SSLCZ_STORE_PASSWORD, and sandbox URL when SSLCZ_IS_LIVE=false', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 'SUCCESS',
        GatewayPageURL: 'https://sandbox.sslcommerz.com/EasyCheckOut/test123',
        sessionkey: 'SESS-123',
      }),
    });
    global.fetch = fetchMock as any;

    const provider = createProvider({
      NODE_ENV: 'production',
      SSLCZ_STORE_ID: 'sandbox_store_123',
      SSLCZ_STORE_PASSWORD: 'sandbox_pass_456',
      SSLCZ_IS_LIVE: 'false',
    });

    const result = await provider.initPayment({
      transactionId: 'BH-TXN-1',
      amount: 250,
      customerName: 'Test User',
      productName: 'Book Order',
      category: 'Books',
    });

    expect(result.gatewayUrl).toBe('https://sandbox.sslcommerz.com/EasyCheckOut/test123');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://sandbox.sslcommerz.com/gwprocess/v4/api.php');
    expect(init.body).toContain('store_id=sandbox_store_123');
    expect(init.body).toContain('store_passwd=sandbox_pass_456');
  });

  it('uses live URL for initPayment and validateOrder when SSLCZ_IS_LIVE=true', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 'VALID',
        tran_id: 'BH-TXN-2',
        val_id: 'VAL-99',
        amount: '300',
        currency: 'BDT',
      }),
    });
    global.fetch = fetchMock as any;

    const provider = createProvider({
      NODE_ENV: 'development',
      SSLCZ_STORE_ID: 'live_store_123',
      SSLCZ_STORE_PASSWORD: 'live_pass_456',
      SSLCZ_IS_LIVE: 'true',
    });

    await provider.validateOrder('VAL-99');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url] = fetchMock.mock.calls[0];
    expect(url).toContain('https://securepay.sslcommerz.com/validator/api/validationserverAPI.php');
    expect(url).toContain('store_id=live_store_123');
    expect(url).toContain('store_passwd=live_pass_456');
  });

  it('throws ServiceUnavailableException in production when SSLCZ credentials are missing', async () => {
    process.env.NODE_ENV = 'production';
    const provider = createProvider({ NODE_ENV: 'production' });

    await expect(
      provider.initPayment({
        transactionId: 'BH-TXN-3',
        amount: 100,
        customerName: 'User',
        productName: 'Book',
        category: 'Books',
      }),
    ).rejects.toThrow(ServiceUnavailableException);
  });
});
