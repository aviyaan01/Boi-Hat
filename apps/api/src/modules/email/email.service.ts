import { Injectable, Logger, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { BrevoEmailProvider } from './brevo-email.provider';

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text?: string;
  from?: string;
}

export interface EmailTransportAdapter {
  readonly name: EmailProviderType;
  send(message: EmailMessage): Promise<boolean>;
}

export interface IEmailService {
  sendEmail(message: EmailMessage): Promise<boolean>;
  sendVerificationCode(to: string, code: string, purpose: 'signup' | 'login'): Promise<boolean>;
}

export type EmailProviderType = 'smtp' | 'brevo' | 'resend' | 'console';

export interface DailyEmailQuotaStatus {
  date: string;
  sent: number;
  limit: number;
  remaining: number;
  percentUsed: number;
}

const DEFAULT_EMAIL_DAILY_LIMIT = 300;
const DAILY_LIMIT_ERROR_MESSAGE =
  'Daily email sending limit has been reached. Please try again tomorrow. (দৈনিক ইমেইল পাঠানোর সীমা পূর্ণ হয়েছে। অনুগ্রহ করে আগামীকাল আবার চেষ্টা করুন।)';

@Injectable()
export class EmailService implements IEmailService, OnModuleInit {
  private readonly logger = new Logger(EmailService.name);
  private adapter: EmailTransportAdapter | null = null;
  private provider: EmailProviderType = 'console';
  private isConfigured = false;

  // Global UTC daily send counter
  private dailyDateKey = this.getUtcDateKey();
  private dailyCount = 0;
  private warnedAt80 = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly brevoProvider: BrevoEmailProvider,
  ) {}

  private getEnv(key: string): string | undefined {
    const val = this.configService.get<string>(key) ?? process.env[key];
    return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined;
  }

  private getNodeEnv(): string {
    return (this.getEnv('NODE_ENV') ?? 'development').toLowerCase();
  }

  private getUtcDateKey(): string {
    return new Date().toISOString().slice(0, 10);
  }

  private getDailyLimit(): number {
    const raw = this.getEnv('EMAIL_DAILY_LIMIT');
    const parsed = raw ? Number(raw) : DEFAULT_EMAIL_DAILY_LIMIT;
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : DEFAULT_EMAIL_DAILY_LIMIT;
  }

  private getDefaultFrom(): string {
    return (
      this.getEnv('EMAIL_FROM') ||
      this.getEnv('SMTP_FROM') ||
      this.getEnv('BREVO_SENDER_EMAIL') ||
      'Boi-Hat <no-reply@boihat.com>'
    );
  }

  private syncDailyWindow(): void {
    const today = this.getUtcDateKey();
    if (today !== this.dailyDateKey) {
      this.dailyDateKey = today;
      this.dailyCount = 0;
      this.warnedAt80 = false;
    }
  }

  onModuleInit() {
    const nodeEnv = this.getNodeEnv();
    const isProduction = nodeEnv === 'production';
    const isDevelopment = nodeEnv === 'development';

    const rawProvider = (
      this.configService.get<string>('EMAIL_PROVIDER') ??
      process.env.EMAIL_PROVIDER ??
      (isDevelopment ? 'console' : '')
    )
      .trim()
      .toLowerCase();

    if (isProduction && (!rawProvider || rawProvider === 'console')) {
      throw new Error(
        'CRITICAL: EMAIL_PROVIDER=console (or unset) is not allowed in production. Configure EMAIL_PROVIDER=smtp, brevo, or resend.',
      );
    }

    if (rawProvider === 'console' && !isDevelopment && nodeEnv !== 'test') {
      throw new Error(
        `CRITICAL: EMAIL_PROVIDER=console is only allowed when NODE_ENV=development (current NODE_ENV=${nodeEnv}).`,
      );
    }

    if (rawProvider === 'smtp') {
      this.adapter = this.buildSmtpAdapter(isProduction, isDevelopment);
    } else if (rawProvider === 'brevo') {
      this.adapter = this.buildBrevoAdapter(isProduction);
    } else if (rawProvider === 'resend') {
      this.adapter = this.buildResendAdapter(isProduction, isDevelopment);
    } else if (rawProvider === 'console') {
      this.adapter = this.buildConsoleAdapter();
    } else {
      throw new Error(
        `CRITICAL: Unsupported EMAIL_PROVIDER "${rawProvider}". Use smtp, brevo, resend, or console (development only).`,
      );
    }

    this.provider = this.adapter.name;
  }

  private buildSmtpAdapter(isProduction: boolean, isDevelopment: boolean): EmailTransportAdapter {
    const host = this.getEnv('SMTP_HOST');
    const port = Number(this.configService.get<number>('SMTP_PORT') ?? process.env.SMTP_PORT ?? 587);
    const user = this.getEnv('SMTP_USER');
    const pass = this.getEnv('SMTP_PASS');

    if (!host || !user || !pass) {
      if (isProduction || !isDevelopment) {
        throw new Error(
          'CRITICAL: SMTP_HOST, SMTP_USER, and SMTP_PASS are required when EMAIL_PROVIDER=smtp in production.',
        );
      }
      this.logger.warn(
        'SMTP configuration incomplete in development. Falling back to console logging.',
      );
      return this.buildConsoleAdapter();
    }

    const secureFlag = this.getEnv('SMTP_SECURE');
    const secure = secureFlag ? secureFlag.toLowerCase() === 'true' : port === 465;

    const transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: { user, pass },
    });

    this.isConfigured = true;
    this.logger.log(`✓ Email service configured with SMTP transport (${host}:${port}).`);

    return {
      name: 'smtp',
      send: async (message: EmailMessage) => {
        try {
          await transporter.sendMail({
            from: message.from || this.getDefaultFrom(),
            to: message.to,
            subject: message.subject,
            text: message.text,
            html: message.html,
          });
          this.logger.log(`Email successfully dispatched via SMTP to ${message.to}`);
          return true;
        } catch (err: any) {
          this.logger.error(`Error sending email to ${message.to} via SMTP: ${err?.message || err}`);
          throw new ServiceUnavailableException('ইমেইল পাঠানো যায়নি, কিছুক্ষণ পর চেষ্টা করুন');
        }
      },
    };
  }

  private buildBrevoAdapter(isProduction: boolean): EmailTransportAdapter {
    const brevoKey = this.getEnv('BREVO_API_KEY');
    if (!brevoKey && isProduction) {
      throw new Error(
        'CRITICAL: BREVO_API_KEY is required in production when EMAIL_PROVIDER=brevo.',
      );
    }

    this.isConfigured = Boolean(brevoKey);
    this.logger.log('✓ Email service configured with HTTPS Brevo API provider.');

    return {
      name: 'brevo',
      send: async (message: EmailMessage) => {
        return this.brevoProvider.sendEmail({
          to: message.to,
          subject: message.subject,
          htmlContent: message.html,
          textContent: message.text,
        });
      },
    };
  }

  private buildResendAdapter(isProduction: boolean, isDevelopment: boolean): EmailTransportAdapter {
    const apiKey = this.getEnv('RESEND_API_KEY');
    if (!apiKey) {
      if (isProduction || !isDevelopment) {
        throw new Error(
          'CRITICAL: RESEND_API_KEY is required in production when EMAIL_PROVIDER=resend.',
        );
      }
      this.logger.warn(
        'RESEND_API_KEY is missing in development. Falling back to console logging.',
      );
      return this.buildConsoleAdapter();
    }

    this.isConfigured = true;
    this.logger.log('✓ Email service configured with Resend HTTPS API provider.');

    return {
      name: 'resend',
      send: async (message: EmailMessage) => {
        try {
          const response = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              from: message.from || this.getDefaultFrom(),
              to: [message.to],
              subject: message.subject,
              html: message.html,
              text: message.text,
            }),
          });

          if (!response.ok) {
            const errBody = await response.text().catch(() => '');
            throw new Error(`Resend API error ${response.status}: ${errBody}`);
          }

          this.logger.log(`Email successfully dispatched via Resend to ${message.to}`);
          return true;
        } catch (err: any) {
          this.logger.error(`Error sending email to ${message.to} via Resend: ${err?.message || err}`);
          throw new ServiceUnavailableException('ইমেইল পাঠানো যায়নি, কিছুক্ষণ পর চেষ্টা করুন');
        }
      },
    };
  }

  private buildConsoleAdapter(): EmailTransportAdapter {
    this.isConfigured = true;
    this.logger.log(
      'Email service running in console mode (development only). Outgoing emails will be printed to console logs.',
    );

    return {
      name: 'console',
      send: async (message: EmailMessage) => {
        if (this.getNodeEnv() === 'production') {
          throw new ServiceUnavailableException('ইমেইল সার্ভিস কনফিগার করা হয়নি');
        }
        this.logger.log(
          `\n======================================================\n📧 [EMAIL DISPATCH - CONSOLE]\nTo: ${message.to}\nSubject: ${message.subject}\n${message.text || ''}\n======================================================`,
        );
        return true;
      },
    };
  }

  getHealthStatus(): { provider: EmailProviderType; configured: boolean } {
    return {
      provider: this.provider,
      configured: this.isConfigured,
    };
  }

  getDailyQuotaStatus(): DailyEmailQuotaStatus {
    this.syncDailyWindow();
    const limit = this.getDailyLimit();
    const sent = this.dailyCount;
    return {
      date: this.dailyDateKey,
      sent,
      limit,
      remaining: Math.max(0, limit - sent),
      percentUsed: limit > 0 ? Math.round((sent / limit) * 100) : 100,
    };
  }

  private reserveDailyQuota(to: string): void {
    this.syncDailyWindow();
    const limit = this.getDailyLimit();

    if (this.dailyCount >= limit) {
      this.logger.error(
        `[EMAIL QUOTA EXCEEDED] Global daily email limit reached (${this.dailyCount}/${limit}). Blocking email to ${to}.`,
      );
      throw new ServiceUnavailableException(DAILY_LIMIT_ERROR_MESSAGE);
    }

    this.dailyCount += 1;
    const warningThreshold = Math.ceil(limit * 0.8);
    if (!this.warnedAt80 && this.dailyCount >= warningThreshold) {
      this.warnedAt80 = true;
      const pct = Math.round((this.dailyCount / limit) * 100);
      this.logger.warn(
        `[EMAIL QUOTA WARNING] Global daily email sends reached ${this.dailyCount}/${limit} (${pct}% of EMAIL_DAILY_LIMIT).`,
      );
    }
  }

  async sendEmail(message: EmailMessage): Promise<boolean> {
    if (!this.adapter) {
      this.onModuleInit();
    }

    this.reserveDailyQuota(message.to);

    try {
      return await this.adapter!.send(message);
    } catch (err) {
      // Roll back quota on transport failure so failed sends do not burn daily quota
      this.dailyCount = Math.max(0, this.dailyCount - 1);
      throw err;
    }
  }

  async sendVerificationCode(
    to: string,
    code: string,
    purpose: 'signup' | 'login',
  ): Promise<boolean> {
    const actionTextBn = purpose === 'signup' ? 'রেজিস্ট্রেশন' : 'লগইন';
    const actionTextEn = purpose === 'signup' ? 'sign up for' : 'log in to';

    const subject =
      purpose === 'signup'
        ? 'বই-হাট অ্যাকাউন্ট ভেরিফিকেশন কোড'
        : 'বই-হাট লগইন ভেরিফিকেশন কোড';

    const textContent = `
আপনার বই-হাট ভেরিফিকেশন কোড: ${code}.
কোডটি ৫ মিনিট পর্যন্ত কার্যকর থাকবে। এই কোড কাউকে শেয়ার করবেন না।

---
Your Boi-Hat verification code is: ${code}.
The code is valid for 5 minutes. Do not share this code with anyone.
    `.trim();

    const htmlContent = `
<div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px; background-color: #ffffff;">
  <div style="text-align: center; margin-bottom: 24px;">
    <h1 style="color: #059669; margin: 0; font-size: 28px;">বই-হাট (Boi-Hat)</h1>
    <p style="color: #64748b; font-size: 14px; margin-top: 4px;">বাংলাদেশের বইপ্রেমীদের বিশ্বস্ত মার্কেটপ্লেস</p>
  </div>
  <div style="background-color: #ecfdf5; border-left: 4px solid #059669; padding: 16px; border-radius: 6px; margin-bottom: 24px;">
    <p style="margin: 0; color: #065f46; font-size: 15px; font-weight: bold;">
      ${actionTextBn} নিশ্চিত করতে নিচের ৬ ডিজিটের ভেরিফিকেশন কোডটি ব্যবহার করুন:
    </p>
  </div>
  <div style="text-align: center; margin: 32px 0;">
    <span style="display: inline-block; font-size: 36px; font-weight: bold; letter-spacing: 8px; color: #0f172a; background-color: #f1f5f9; padding: 12px 28px; border-radius: 8px; border: 1px dashed #059669;">
      ${code}
    </span>
  </div>
  <p style="color: #334155; font-size: 14px; line-height: 1.6;">
    ⏱️ <strong>কোডটি ৫ মিনিট পর্যন্ত কার্যকর থাকবে।</strong><br>
    🔒 <strong>নিরাপত্তা সতর্কতা:</strong> বই-হাট প্রতিনিধি কখনো আপনার কাছে এই কোড জানতে চাইবে না। এই কোড কাউকে শেয়ার করবেন না।
  </p>
  <hr style="border: 0; border-top: 1px solid #e2e8f0; margin: 24px 0;">
  <p style="color: #64748b; font-size: 13px; line-height: 1.5;">
    Your Boi-Hat verification code to ${actionTextEn} your account is <strong>${code}</strong>. Valid for 5 minutes. Never share this code with anyone.
  </p>
  <div style="text-align: center; margin-top: 24px; color: #94a3b8; font-size: 12px;">
    &copy; ${new Date().getFullYear()} বই-হাট (Boi-Hat). সর্বস্বত্ব সংরক্ষিত।
  </div>
</div>
    `.trim();

    if (this.getNodeEnv() === 'development' && this.provider !== 'console') {
      this.logger.log(
        `\n======================================================\n📧 [EMAIL DISPATCH - DEV LOG]\nTo: ${to}\nPurpose: ${purpose.toUpperCase()}\nCode: ${code}\nValid: 5 Minutes\n======================================================`,
      );
    }

    return this.sendEmail({
      to,
      subject,
      html: htmlContent,
      text: textContent,
    });
  }
}
