import {
  Injectable,
  BadRequestException,
  UnauthorizedException,
  ConflictException,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { UsersRepository } from '../users/users.repository';
import { AuthRepository } from './auth.repository';
import { EmailService } from '../email/email.service';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';

const RESERVED_USERNAMES = new Set([
  'admin',
  'administrator',
  'support',
  'boihat',
  'boi-hat',
  'boi_hat',
  'root',
  'api',
  'null',
  'undefined',
  'system',
  'moderator',
  'help',
  'test',
  'official',
  'auth',
  'user',
  'superuser',
  'owner',
]);

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly jwtAccessSecret: string;
  private readonly jwtRefreshSecret: string;

  constructor(
    private readonly usersRepo: UsersRepository,
    private readonly authRepo: AuthRepository,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly emailService: EmailService,
  ) {
    const accessSecret =
      this.configService.get<string>('JWT_ACCESS_SECRET') ||
      this.configService.get<string>('JWT_SECRET');
    const refreshSecret = this.configService.get<string>('JWT_REFRESH_SECRET');

    if (!accessSecret || accessSecret.length < 32) {
      throw new Error(
        'FATAL: JWT_ACCESS_SECRET (or JWT_SECRET) must be configured and at least 32 characters long.',
      );
    }
    if (!refreshSecret || refreshSecret.length < 32) {
      throw new Error(
        'FATAL: JWT_REFRESH_SECRET must be configured and at least 32 characters long.',
      );
    }

    this.jwtAccessSecret = accessSecret;
    this.jwtRefreshSecret = refreshSecret;
  }

  private getOtpRateLimits() {
    const ipMax = Number(
      this.configService.get<string>('OTP_IP_RATE_LIMIT') ?? process.env.OTP_IP_RATE_LIMIT ?? 20,
    );
    const emailMax = Number(
      this.configService.get<string>('OTP_EMAIL_RATE_LIMIT') ??
        process.env.OTP_EMAIL_RATE_LIMIT ??
        5,
    );
    const windowSeconds = Number(
      this.configService.get<string>('OTP_RATE_LIMIT_WINDOW_SECONDS') ??
        process.env.OTP_RATE_LIMIT_WINDOW_SECONDS ??
        3600,
    );
    const cooldownSeconds = Number(
      this.configService.get<string>('OTP_RESEND_COOLDOWN_SECONDS') ??
        process.env.OTP_RESEND_COOLDOWN_SECONDS ??
        60,
    );
    return {
      ipMax: Number.isFinite(ipMax) && ipMax > 0 ? ipMax : 20,
      emailMax: Number.isFinite(emailMax) && emailMax > 0 ? emailMax : 5,
      windowSeconds: Number.isFinite(windowSeconds) && windowSeconds > 0 ? windowSeconds : 3600,
      cooldownSeconds:
        Number.isFinite(cooldownSeconds) && cooldownSeconds >= 0 ? cooldownSeconds : 60,
    };
  }

  private shouldReturnDevCode(): boolean {
    const nodeEnv = this.configService.get<string>('NODE_ENV') ?? process.env.NODE_ENV;
    if (nodeEnv === 'production') {
      return false;
    }
    const allowDevCode =
      this.configService.get<string>('ALLOW_DEV_CODE') ?? process.env.ALLOW_DEV_CODE ?? 'false';
    const otpDevMode =
      this.configService.get<string>('OTP_DEV_MODE') ?? process.env.OTP_DEV_MODE ?? 'false';
    return nodeEnv === 'development' && (allowDevCode === 'true' || otpDevMode === 'true');
  }

  // ==========================================================================
  // 1. Live Username Availability
  // ==========================================================================
  async checkUsernameAvailable(rawUsername: string, clientIp: string) {
    // DB-backed rate limit: 60 checks per minute per IP
    const rl = await this.authRepo.checkAndIncrementRateLimit(`rl:uname:${clientIp}`, 60, 60);
    if (!rl.allowed) {
      throw new HttpException(
        `Too many requests. Please wait ${rl.retryAfterSeconds} seconds.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const username = (rawUsername || '').trim().toLowerCase();

    // Validation: 3-20 chars, lowercase a-z, 0-9, _, .
    if (username.length < 3 || username.length > 20) {
      return {
        available: false,
        username,
        message: 'ইউজারনেম ৩ থেকে ২০ অক্ষরের মধ্যে হতে হবে (Must be 3-20 characters)',
      };
    }

    if (!/^[a-z]/.test(username)) {
      return {
        available: false,
        username,
        message: 'ইউজারনেম অবশ্যই ইংরেজি অক্ষর দিয়ে শুরু হতে হবে (Must start with a letter)',
      };
    }

    if (!/^[a-z0-9_.]+$/.test(username)) {
      return {
        available: false,
        username,
        message: 'শুধুমাত্র ইংরেজি ছোট হাতের অক্ষর, সংখ্যা, আন্ডারস্কোর (_) এবং ডট (.) ব্যবহার করা যাবে',
      };
    }

    if (/\.{2,}|_{2,}|\._|_\./.test(username)) {
      return {
        available: false,
        username,
        message: 'পরপর একাধিক ডট বা আন্ডারস্কোর ব্যবহার করা যাবে না (No consecutive dots/underscores)',
      };
    }

    if (RESERVED_USERNAMES.has(username)) {
      return {
        available: false,
        username,
        message: 'এই ইউজারনেমটি সিস্টেমের জন্য সংরক্ষিত (Reserved username)',
      };
    }

    const isTaken = await this.usersRepo.isUsernameTaken(username);
    if (isTaken) {
      const suggestions: string[] = [];
      const candidates = [
        `${username}${Math.floor(10 + Math.random() * 90)}`,
        `${username}_bd`,
        `${username}.${Math.floor(100 + Math.random() * 900)}`,
        `${username}book`,
      ];

      for (const candidate of candidates) {
        if (candidate.length <= 20 && !(await this.usersRepo.isUsernameTaken(candidate))) {
          suggestions.push(candidate);
          if (suggestions.length >= 3) break;
        }
      }

      return {
        available: false,
        username,
        message: 'ইউজারনেমটি আগে থেকেই নেওয়া (Username already taken)',
        suggestions,
      };
    }

    return {
      available: true,
      username,
      message: 'এই ইউজারনেম পাওয়া যাবে (Username available)',
    };
  }

  // ==========================================================================
  // 2. Signup Flow
  // ==========================================================================
  async requestSignupCode(
    dto: { name: string; username: string; email: string },
    clientIp: string,
  ) {
    const cleanName = (dto.name || '').trim().replace(/\s+/g, ' ');
    const lowerUsername = (dto.username || '').trim().toLowerCase();
    const lowerEmail = (dto.email || '').trim().toLowerCase();

    // Validate Name: 2-60 chars, letters, Unicode marks (Bangla vowel signs/hasant), spaces, dots
    if (cleanName.length < 2 || cleanName.length > 60 || !/^[\p{L}\p{M}\s.()'-]{2,60}$/u.test(cleanName)) {
      throw new BadRequestException('নাম ২-৬০ অক্ষরের হতে হবে এবং শুধুমাত্র বর্ণ, স্পেস ও ডট গ্রহণযোগ্য');
    }

    // Validate Username
    const check = await this.checkUsernameAvailable(lowerUsername, clientIp);
    if (!check.available) {
      if (check.message.includes('নেওয়া') || check.message.includes('taken')) {
        throw new ConflictException(check.message);
      }
      throw new BadRequestException(check.message);
    }

    // Check if email already registered
    const emailTaken = await this.usersRepo.isEmailTaken(lowerEmail);
    if (emailTaken) {
      throw new ConflictException('ইমেইলটি আগে থেকেই নিবন্ধিত। দয়া করে লগইন করুন (Email already registered. Please log in)');
    }

    // Check if username already taken by an active user
    const usernameTaken = await this.usersRepo.getUserByUsername(lowerUsername);
    if (usernameTaken) {
      throw new ConflictException('ইউজারনেমটি আগে থেকেই নেওয়া (Username already taken)');
    }

    // Rate Limiting in DB (configurable via OTP_* env vars):
    const limits = this.getOtpRateLimits();
    // 1. Per-IP OTP rate limit
    const ipRl = await this.authRepo.checkAndIncrementRateLimit(
      `rl:ip:${clientIp}`,
      limits.ipMax,
      limits.windowSeconds,
    );
    if (!ipRl.allowed) {
      throw new HttpException(
        `আইপি থেকে অতিরিক্ত অনুরোধ করা হয়েছে। দয়া করে ${Math.ceil((ipRl.retryAfterSeconds || 60) / 60)} মিনিট পর চেষ্টা করুন।`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // 2. Per-email OTP rate limit & resend cooldown
    const emailRl = await this.authRepo.checkAndIncrementRateLimit(
      `rl:email:${lowerEmail}`,
      limits.emailMax,
      limits.windowSeconds,
      limits.cooldownSeconds,
    );
    if (!emailRl.allowed) {
      throw new HttpException(
        `দয়া করে ${emailRl.retryAfterSeconds} সেকেন্ড পর পুনরায় কোড পাঠানোর চেষ্টা করুন।`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // Generate cryptographically secure 6-digit code
    const code = crypto.randomInt(100000, 1000000).toString();
    const salt = await bcrypt.genSalt(10);
    const codeHash = await bcrypt.hash(code, salt);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes

    // Store in DB email_verifications table
    const verificationRecord = await this.authRepo.createEmailVerification({
      email: lowerEmail,
      code_hash: codeHash,
      purpose: 'signup',
      pending_payload: {
        name: cleanName,
        username: lowerUsername,
      },
      expires_at: expiresAt,
    });

    // Send email dispatch with rate-limit rollback on delivery failure
    try {
      await this.emailService.sendVerificationCode(lowerEmail, code, 'signup');
    } catch (err) {
      await this.authRepo.deleteVerificationById(verificationRecord.id);
      await this.authRepo.decrementRateLimit(`rl:ip:${clientIp}`);
      await this.authRepo.decrementRateLimit(`rl:email:${lowerEmail}`);
      throw err;
    }

    const shouldIncludeDevCode = this.shouldReturnDevCode();

    return {
      message: 'ভেরিফিকেশন কোড আপনার ইমেইলে পাঠানো হয়েছে (Verification code sent to your email)',
      expires_in_seconds: 300,
      resend_cooldown_seconds: 60,
      dev_code: shouldIncludeDevCode ? code : undefined,
    };
  }

  async verifySignupCode(dto: { email: string; code: string }) {
    const lowerEmail = (dto.email || '').trim().toLowerCase();
    const code = (dto.code || '').trim();

    const verification = await this.authRepo.findActiveVerification(lowerEmail, 'signup');
    if (!verification) {
      throw new BadRequestException('কোন সক্রিয় ভেরিফিকেশন কোড পাওয়া যায়নি। নতুন কোড অনুরোধ করুন।');
    }

    if (new Date() > new Date(verification.expires_at)) {
      await this.authRepo.consumeVerification(verification.id);
      throw new BadRequestException('ভেরিফিকেশন কোডের মেয়াদ শেষ হয়ে গেছে। দয়া করে নতুন কোড নিন।');
    }

    if (verification.attempts >= 5) {
      await this.authRepo.consumeVerification(verification.id);
      throw new BadRequestException('অতিরিক্ত ভুল চেষ্টা করা হয়েছে। কোডটি বাতিল করা হয়েছে।');
    }

    const isValid = await bcrypt.compare(code, verification.code_hash);
    if (!isValid) {
      await this.authRepo.incrementVerificationAttempts(verification.id);
      throw new BadRequestException('ভুল ভেরিফিকেশন কোড। দয়া করে সঠিক কোড দিন।');
    }

    const payload = verification.pending_payload as any;
    if (!payload || !payload.username || !payload.name) {
      throw new BadRequestException('অনুরোধটির তথ্য পাওয়া যায়নি। পুনরায় রেজিস্ট্রেশন করুন।');
    }

    // Atomic creation in PostgreSQL (unique constraints on email/username)
    const user = await this.usersRepo.createUserFromVerification({
      name: payload.name,
      username: payload.username,
      email: lowerEmail,
    });

    // Mark verification consumed
    await this.authRepo.consumeVerification(verification.id);

    const tokens = this.generateTokens(user);

    return {
      user,
      isNewUser: true,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  }

  // ==========================================================================
  // 3. Login Flow (Generic Response to prevent account enumeration)
  // ==========================================================================
  async requestLoginCode(dto: { identifier: string }, clientIp: string) {
    const identifier = (dto.identifier || '').trim().toLowerCase();

    // Per-IP OTP rate limit
    const limits = this.getOtpRateLimits();
    const ipRl = await this.authRepo.checkAndIncrementRateLimit(
      `rl:ip:${clientIp}`,
      limits.ipMax,
      limits.windowSeconds,
    );
    if (!ipRl.allowed) {
      throw new HttpException(
        `আইপি থেকে অতিরিক্ত অনুরোধ করা হয়েছে। দয়া করে ${Math.ceil((ipRl.retryAfterSeconds || 60) / 60)} মিনিট পর চেষ্টা করুন।`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const user = await this.usersRepo.getUserByIdentifier(identifier);
    const shouldIncludeDevCode = this.shouldReturnDevCode();

    // Account Enumeration Defense: If user doesn't exist, execute dummy delay and return identical message
    if (!user || !user.email) {
      await bcrypt.hash('dummy_salt_timing_mitigation', 10);
      return {
        message: 'যদি এই ইমেইল বা ইউজারনেমে কোনো অ্যাকাউন্ট থাকে, তবে ভেরিফিকেশন কোড পাঠানো হয়েছে।',
        expires_in_seconds: 300,
        resend_cooldown_seconds: 60,
      };
    }

    if (user.is_banned) {
      throw new UnauthorizedException('আপনার অ্যাকাউন্টটি সাময়িকভাবে স্থগিত করা হয়েছে।');
    }

    const targetEmail = user.email.toLowerCase();

    // Per-email OTP rate limit & resend cooldown
    const emailRl = await this.authRepo.checkAndIncrementRateLimit(
      `rl:email:${targetEmail}`,
      limits.emailMax,
      limits.windowSeconds,
      limits.cooldownSeconds,
    );
    if (!emailRl.allowed) {
      throw new HttpException(
        `দয়া করে ${emailRl.retryAfterSeconds} সেকেন্ড পর পুনরায় কোড পাঠানোর চেষ্টা করুন।`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const code = crypto.randomInt(100000, 1000000).toString();
    const salt = await bcrypt.genSalt(10);
    const codeHash = await bcrypt.hash(code, salt);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

    const verificationRecord = await this.authRepo.createEmailVerification({
      email: targetEmail,
      code_hash: codeHash,
      purpose: 'login',
      expires_at: expiresAt,
    });

    try {
      await this.emailService.sendVerificationCode(targetEmail, code, 'login');
    } catch (err) {
      await this.authRepo.deleteVerificationById(verificationRecord.id);
      await this.authRepo.decrementRateLimit(`rl:ip:${clientIp}`);
      await this.authRepo.decrementRateLimit(`rl:email:${targetEmail}`);
      throw err;
    }

    return {
      message: 'যদি এই ইমেইল বা ইউজারনেমে কোনো অ্যাকাউন্ট থাকে, তবে ভেরিফিকেশন কোড পাঠানো হয়েছে।',
      expires_in_seconds: 300,
      resend_cooldown_seconds: 60,
      dev_code: shouldIncludeDevCode ? code : undefined,
    };
  }

  async verifyLoginCode(dto: { identifier: string; code: string }) {
    const identifier = (dto.identifier || '').trim().toLowerCase();
    const code = (dto.code || '').trim();

    const user = await this.usersRepo.getUserByIdentifier(identifier);
    if (!user || !user.email) {
      throw new BadRequestException('ভুল ভেরিফিকেশন কোড অথবা অ্যাকাউন্ট পাওয়া যায়নি।');
    }

    if (user.is_banned) {
      throw new UnauthorizedException('অ্যাকাউন্টটি স্থগিত করা হয়েছে।');
    }

    const verification = await this.authRepo.findActiveVerification(user.email.toLowerCase(), 'login');
    if (!verification) {
      throw new BadRequestException('কোন সক্রিয় লগইন ভেরিফিকেশন কোড পাওয়া যায়নি।');
    }

    if (new Date() > new Date(verification.expires_at)) {
      await this.authRepo.consumeVerification(verification.id);
      throw new BadRequestException('কোডের মেয়াদ শেষ হয়ে গেছে। নতুন কোড অনুরোধ করুন।');
    }

    if (verification.attempts >= 5) {
      await this.authRepo.consumeVerification(verification.id);
      throw new BadRequestException('অতিরিক্ত ভুল চেষ্টা করা হয়েছে। নতুন কোড অনুরোধ করুন।');
    }

    const isValid = await bcrypt.compare(code, verification.code_hash);
    if (!isValid) {
      await this.authRepo.incrementVerificationAttempts(verification.id);
      throw new BadRequestException('ভুল ভেরিফিকেশন কোড। দয়া করে আবার চেষ্টা করুন।');
    }

    await this.authRepo.consumeVerification(verification.id);

    const tokens = this.generateTokens(user);

    return {
      user,
      isNewUser: false,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  }

  // ==========================================================================
  // 4. Token Refresh (with token_version verification + rotation) & Logout
  // ==========================================================================
  async refreshToken(refreshToken?: string) {
    if (!refreshToken) {
      throw new UnauthorizedException('Refresh token is required');
    }

    try {
      const payload = this.jwtService.verify(refreshToken, {
        secret: this.jwtRefreshSecret,
      });
      const user = await this.usersRepo.getUserById(payload.sub);
      if (!user || user.is_banned) {
        throw new UnauthorizedException('Invalid refresh token');
      }

      const currentVersion = user.token_version ?? 1;
      if (payload.token_version === undefined || payload.token_version !== currentVersion) {
        throw new UnauthorizedException('Refresh token has been revoked');
      }

      // Rotate refresh token by incrementing token_version so the old refresh token cannot be reused
      const rotatedUser = await this.usersRepo.incrementTokenVersion(user.id);
      return this.generateTokens(rotatedUser || { ...user, token_version: currentVersion + 1 });
    } catch (e) {
      if (e instanceof UnauthorizedException) {
        throw e;
      }
      throw new UnauthorizedException('Expired or invalid refresh token');
    }
  }

  async logout(userId: string) {
    await this.usersRepo.incrementTokenVersion(userId);
  }

  private generateTokens(user: any) {
    const payload = {
      sub: user.id,
      email: user.email,
      username: user.username,
      phone: user.phone,
      role: user.role,
      token_version: user.token_version ?? 1,
    };

    const accessToken = this.jwtService.sign(payload, {
      secret: this.jwtAccessSecret,
      expiresIn: '15m',
    });

    const refreshToken = this.jwtService.sign(payload, {
      secret: this.jwtRefreshSecret,
      expiresIn: '30d',
    });

    return { accessToken, refreshToken };
  }
}
