import { Logger } from '@nestjs/common';

export function validateEnvironment(): string[] {
  const isProduction = process.env.NODE_ENV === 'production';
  const errors: string[] = [];

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl || databaseUrl.trim().length === 0) {
    if (isProduction) {
      errors.push('DATABASE_URL is required in production (must be a valid Neon/PostgreSQL connection string).');
    }
  }

  const accessSecret = process.env.JWT_ACCESS_SECRET || process.env.JWT_SECRET;
  const refreshSecret = process.env.JWT_REFRESH_SECRET;

  if (!accessSecret || accessSecret.length < 32) {
    errors.push('JWT_ACCESS_SECRET (or JWT_SECRET) is required and must be at least 32 characters long.');
  }
  if (!refreshSecret || refreshSecret.length < 32) {
    errors.push('JWT_REFRESH_SECRET is required and must be at least 32 characters long.');
  }
  if (isProduction && accessSecret && refreshSecret && accessSecret === refreshSecret) {
    errors.push('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct and different from each other in production.');
  }

  const emailProvider = (process.env.EMAIL_PROVIDER || (isProduction ? '' : 'console'))
    .trim()
    .toLowerCase();

  if (isProduction) {
    if (!emailProvider || emailProvider === 'console') {
      errors.push(
        'EMAIL_PROVIDER must be configured to a real provider (resend, smtp, or brevo) in production; console mode is forbidden.',
      );
    } else if (emailProvider === 'resend') {
      if (!process.env.RESEND_API_KEY || process.env.RESEND_API_KEY.trim().length === 0) {
        errors.push('RESEND_API_KEY is required in production when EMAIL_PROVIDER=resend.');
      }
    } else if (emailProvider === 'smtp') {
      if (
        !process.env.SMTP_HOST?.trim() ||
        !process.env.SMTP_USER?.trim() ||
        !process.env.SMTP_PASS?.trim()
      ) {
        errors.push(
          'SMTP_HOST, SMTP_USER, and SMTP_PASS are required in production when EMAIL_PROVIDER=smtp.',
        );
      }
    } else if (emailProvider === 'brevo') {
      if (!process.env.BREVO_API_KEY || process.env.BREVO_API_KEY.trim().length === 0) {
        errors.push('BREVO_API_KEY is required in production when EMAIL_PROVIDER=brevo.');
      }
    } else {
      errors.push(
        `Unsupported EMAIL_PROVIDER "${emailProvider}" in production. Use resend, smtp, or brevo.`,
      );
    }
  }

  const storageProvider = (process.env.STORAGE_PROVIDER || (isProduction ? 'cloudinary' : 'local')).toLowerCase();
  if (storageProvider === 'cloudinary') {
    if (!process.env.CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_CLOUD_NAME.trim().length === 0) {
      if (isProduction) errors.push('CLOUDINARY_CLOUD_NAME is required in production when STORAGE_PROVIDER=cloudinary.');
    }
    if (!process.env.CLOUDINARY_API_KEY || process.env.CLOUDINARY_API_KEY.trim().length === 0) {
      if (isProduction) errors.push('CLOUDINARY_API_KEY is required in production when STORAGE_PROVIDER=cloudinary.');
    }
    if (!process.env.CLOUDINARY_API_SECRET || process.env.CLOUDINARY_API_SECRET.trim().length === 0) {
      if (isProduction) errors.push('CLOUDINARY_API_SECRET is required in production when STORAGE_PROVIDER=cloudinary.');
    }
  }

  return errors;
}

export function validateEnvironmentOrExit(): void {
  const logger = new Logger('EnvValidator');
  const errors = validateEnvironment();

  if (errors.length > 0) {
    logger.error('================================================================================');
    logger.error('CRITICAL CONFIGURATION ERROR: SERVER CANNOT START DUE TO INVALID ENVIRONMENT:');
    errors.forEach((err, idx) => logger.error(`  ${idx + 1}. ${err}`));
    logger.error('================================================================================');
    process.exit(1);
  }

  logger.log(`✓ Environment validation passed (Mode: ${process.env.NODE_ENV || 'development'}).`);
}
