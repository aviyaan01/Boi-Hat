import { Logger } from '@nestjs/common';

export type PaymentsMode = 'mock' | 'sandbox' | 'live' | 'disabled';

export function normalizeCorsOrigin(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed === '*') {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    return `${parsed.protocol.toLowerCase()}//${parsed.host.toLowerCase()}`;
  } catch {
    return trimmed.toLowerCase();
  }
}

export function parseCorsOrigins(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => normalizeCorsOrigin(s))
    .filter(Boolean);
}

export function isCloudinaryConfigured(): boolean {
  if (process.env.CLOUDINARY_URL && process.env.CLOUDINARY_URL.trim().length > 0) {
    return true;
  }
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME?.trim() &&
      process.env.CLOUDINARY_API_KEY?.trim() &&
      process.env.CLOUDINARY_API_SECRET?.trim(),
  );
}

export function getPaymentsMode(): PaymentsMode {
  const storeId = (process.env.SSLCOMMERZ_STORE_ID ?? 'boihat_dev').trim();
  const storePassword = (process.env.SSLCOMMERZ_STORE_PASSWORD ?? 'boihat_dev_secret').trim();
  const isLive = process.env.SSLCOMMERZ_IS_LIVE === 'true';

  if (isLive) {
    const hasRealCreds =
      Boolean(storeId) &&
      Boolean(storePassword) &&
      storeId !== 'boihat_dev' &&
      storeId !== 'test_store' &&
      storePassword !== 'boihat_dev_secret';
    return hasRealCreds ? 'live' : 'disabled';
  }

  if (!storeId || storeId === 'boihat_dev' || storeId === 'test_store') {
    return 'mock';
  }
  return 'sandbox';
}

export function logStartupDiagnostics(logger = new Logger('StartupConfig')): void {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const corsOrigins = parseCorsOrigins(process.env.CORS_ORIGINS);
  const emailProvider = (process.env.EMAIL_PROVIDER || (nodeEnv === 'production' ? 'brevo' : 'console')).toLowerCase();
  const cloudinaryStatus = isCloudinaryConfigured() ? 'configured' : 'not-configured';
  const paymentsMode = getPaymentsMode();

  logger.log(
    `Startup Config | NODE_ENV=${nodeEnv} | CORS=[${corsOrigins.join(', ') || 'none'}] | EMAIL_PROVIDER=${emailProvider} | CLOUDINARY=${cloudinaryStatus} | PAYMENTS=${paymentsMode}`,
  );
}

export function validateEnvironmentOrExit(): void {
  const logger = new Logger('EnvValidator');
  const isProduction = process.env.NODE_ENV === 'production';
  const errors: string[] = [];

  const databaseUrl = process.env.DATABASE_URL;
  if (isProduction && (!databaseUrl || databaseUrl.trim().length === 0)) {
    errors.push('DATABASE_URL (missing; required PostgreSQL/Neon connection string in production)');
  }

  const accessSecret = process.env.JWT_ACCESS_SECRET;
  const refreshSecret = process.env.JWT_REFRESH_SECRET;

  if (isProduction) {
    if (!accessSecret || accessSecret.length < 32) {
      errors.push('JWT_ACCESS_SECRET (missing or < 32 characters)');
    }
    if (!refreshSecret || refreshSecret.length < 32) {
      errors.push('JWT_REFRESH_SECRET (missing or < 32 characters)');
    }
    if (accessSecret && refreshSecret && accessSecret === refreshSecret) {
      errors.push('JWT_REFRESH_SECRET (must be distinct from JWT_ACCESS_SECRET)');
    }
  }

  const emailProvider = (process.env.EMAIL_PROVIDER || (isProduction ? 'brevo' : 'console')).toLowerCase();
  if (isProduction && emailProvider === 'brevo') {
    if (!process.env.BREVO_API_KEY || process.env.BREVO_API_KEY.trim().length === 0) {
      errors.push('BREVO_API_KEY (missing; required when EMAIL_PROVIDER=brevo)');
    }
  }

  const storageProvider = (process.env.STORAGE_PROVIDER || (isProduction ? 'cloudinary' : 'local')).toLowerCase();
  if (isProduction && storageProvider === 'cloudinary' && !isCloudinaryConfigured()) {
    if (!process.env.CLOUDINARY_CLOUD_NAME?.trim()) {
      errors.push('CLOUDINARY_CLOUD_NAME (missing; required when STORAGE_PROVIDER=cloudinary)');
    }
    if (!process.env.CLOUDINARY_API_KEY?.trim()) {
      errors.push('CLOUDINARY_API_KEY (missing; required when STORAGE_PROVIDER=cloudinary)');
    }
    if (!process.env.CLOUDINARY_API_SECRET?.trim()) {
      errors.push('CLOUDINARY_API_SECRET (missing; required when STORAGE_PROVIDER=cloudinary)');
    }
  }

  if (errors.length > 0) {
    logger.error(
      `CRITICAL CONFIGURATION ERROR — cannot boot in ${process.env.NODE_ENV || 'development'} mode. Missing/invalid env vars (${errors.length}): ${errors.join('; ')}`,
    );
    process.exit(1);
  }

  logger.log(`✓ Environment validation passed (Mode: ${process.env.NODE_ENV || 'development'}).`);
}
