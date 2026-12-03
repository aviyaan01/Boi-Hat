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
import {
  generateRecoveryCodes,
  hashPassword,
  hashRecoveryCode,
  RECOVERY_CODE_COUNT,
  validatePasswordStrength,
  verifyPassword,
  verifyRecoveryCode,
} from './password-policy';

const RESERVED_USERNAMES = new Set([
  'admin',
  'administrator',
  'support',
  'boihat',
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

// Pre-computed bcrypt cost-12 hash used for constant-time login failure mitigation
const DUMMY_PASSWORD_HASH =
  '$2a$12$C6UzMDM.H6dfI/f/IKxGhu6p1q8yK5P8p0J9E3yJ6x1k0P1h9q9K2';

const INVALID_CREDENTIALS_MESSAGE =
  'Invalid username or password (ভুল ইউজারনেম অথবা পাসওয়ার্ড)';

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOCK_DURATION_MINUTES = 15;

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

  private validateUsernameFormat(rawUsername: string): {
    valid: boolean;
    username: string;
    message?: string;
  } {
    const username = (rawUsername || '').trim().toLowerCase();

    if (username.length < 3 || username.length > 20) {
      return {
        valid: false,
        username,
        message: 'ইউজারনেম ৩ থেকে ২০ অক্ষরের মধ্যে হতে হবে (Must be 3-20 characters)',
      };
    }

    if (!/^[a-z0-9_]{3,20}$/.test(username)) {
      return {
        valid: false,
        username,
        message:
          'শুধুমাত্র ইংরেজি ছোট হাতের অক্ষর (a-z), সংখ্যা (0-9) এবং আন্ডারস্কোর (_) ব্যবহার করা যাবে',
      };
    }

    if (/_{2,}/.test(username)) {
      return {
        valid: false,
        username,
        message: 'পরপর একাধিক আন্ডারস্কোর ব্যবহার করা যাবে না (No consecutive underscores)',
      };
    }

    if (RESERVED_USERNAMES.has(username)) {
      return {
        valid: false,
        username,
        message: 'এই ইউজারনেমটি সিস্টেমের জন্য সংরক্ষিত (Reserved username)',
      };
    }

    return { valid: true, username };
  }

  private sanitizeUser(user: any) {
    if (!user) return null;
    const { password_hash, failed_login_attempts, locked_until, ...safe } = user;
    return safe;
  }

  // ==========================================================================
  // 1. Live Username Availability (fast, rate-limited, no extra leakage)
  // ==========================================================================
  async checkUsernameAvailable(rawUsername: string, clientIp: string) {
    const rl = await this.authRepo.checkAndIncrementRateLimit(`rl:uname:${clientIp}`, 60, 60);
    if (!rl.allowed) {
      throw new HttpException(
        `অতিরিক্ত অনুরোধ করা হয়েছে। দয়া করে ${rl.retryAfterSeconds} সেকেন্ড পর চেষ্টা করুন। (Too many requests. Please wait ${rl.retryAfterSeconds}s.)`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const format = this.validateUsernameFormat(rawUsername);
    if (!format.valid) {
      return {
        available: false,
        username: format.username,
        message: format.message,
      };
    }

    const isTaken = await this.usersRepo.isUsernameTaken(format.username);
    if (isTaken) {
      return {
        available: false,
        username: format.username,
        message: 'ইউজারনেমটি আগে থেকেই নেওয়া (Username already taken)',
      };
    }

    return {
      available: true,
      username: format.username,
      message: 'এই ইউজারনেম পাওয়া যাবে (Username available)',
    };
  }

  // ==========================================================================
  // 2. Signup (username + password + 8 one-time recovery codes)
  // ==========================================================================
  async signup(
    dto: { full_name: string; username: string; password: string },
    clientIp: string,
  ) {
    const cleanName = (dto.full_name || '').trim().replace(/\s+/g, ' ');
    if (
      cleanName.length < 2 ||
      cleanName.length > 60 ||
      !/^[\p{L}\p{M}\s.()'-]{2,60}$/u.test(cleanName)
    ) {
      throw new BadRequestException(
        'নাম ২-৬০ অক্ষরের হতে হবে এবং শুধুমাত্র বর্ণ, স্পেস ও ডট গ্রহণযোগ্য (Full name must be 2-60 valid characters)',
      );
    }

    const format = this.validateUsernameFormat(dto.username);
    if (!format.valid) {
      throw new BadRequestException(format.message);
    }
    const lowerUsername = format.username;

    // Rate limit signup per IP and per username
    const ipRl = await this.authRepo.checkAndIncrementRateLimit(`rl:signup:ip:${clientIp}`, 10, 3600);
    if (!ipRl.allowed) {
      throw new HttpException(
        `অতিরিক্ত সাইনআপ অনুরোধ করা হয়েছে। দয়া করে ${Math.ceil((ipRl.retryAfterSeconds || 60) / 60)} মিনিট পর চেষ্টা করুন। (Too many signup attempts)`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const userRl = await this.authRepo.checkAndIncrementRateLimit(
      `rl:signup:u:${lowerUsername}`,
      5,
      3600,
    );
    if (!userRl.allowed) {
      throw new HttpException(
        `এই ইউজারনেম দিয়ে অতিরিক্ত চেষ্টা করা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন। (Too many attempts)`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // Validate password strength before hashing
    validatePasswordStrength(dto.password, lowerUsername);

    const taken = await this.usersRepo.isUsernameTaken(lowerUsername);
    if (taken) {
      throw new ConflictException('ইউজারনেমটি আগে থেকেই নেওয়া (Username already taken)');
    }

    const passwordHash = await hashPassword(dto.password);
    const user = await this.usersRepo.createUserWithPassword({
      name: cleanName,
      username: lowerUsername,
      password_hash: passwordHash,
    });

    // Generate 8 one-time recovery codes, store ONLY their hashes, return plaintext once
    const recoveryCodes = generateRecoveryCodes(RECOVERY_CODE_COUNT);
    const hashedCodes = await Promise.all(recoveryCodes.map((c) => hashRecoveryCode(c)));
    await this.authRepo.createRecoveryCodes(user.id, hashedCodes);

    const tokens = this.generateTokens(user);

    return {
      user: this.sanitizeUser(user),
      isNewUser: true,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      recovery_codes: recoveryCodes,
    };
  }

  // ==========================================================================
  // 3. Login (username + password, brute-force protection & temporary lockout)
  // ==========================================================================
  async login(dto: { username: string; password: string }, clientIp: string) {
    const lowerUsername = (dto.username || '').trim().toLowerCase();
    const password = dto.password || '';

    // Per-IP and per-username rate limits
    const ipRl = await this.authRepo.checkAndIncrementRateLimit(`rl:login:ip:${clientIp}`, 30, 900);
    if (!ipRl.allowed) {
      throw new HttpException(
        `অতিরিক্ত লগইন চেষ্টা করা হয়েছে। দয়া করে ${Math.ceil((ipRl.retryAfterSeconds || 60) / 60)} মিনিট পর চেষ্টা করুন। (Too many login attempts)`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const userRl = await this.authRepo.checkAndIncrementRateLimit(
      `rl:login:u:${lowerUsername}`,
      15,
      900,
    );
    if (!userRl.allowed) {
      throw new HttpException(
        `অতিরিক্ত লগইন চেষ্টা করা হয়েছে। দয়া করে ${Math.ceil((userRl.retryAfterSeconds || 60) / 60)} মিনিট পর চেষ্টা করুন। (Too many login attempts)`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const userWithSecret = await this.usersRepo.getUserByUsernameWithSecret(lowerUsername);

    if (!userWithSecret || !userWithSecret.password_hash) {
      // Constant-time mitigation against username enumeration
      await verifyPassword(password, DUMMY_PASSWORD_HASH);
      throw new UnauthorizedException(INVALID_CREDENTIALS_MESSAGE);
    }

    if (userWithSecret.is_banned) {
      throw new UnauthorizedException(
        'আপনার অ্যাকাউন্টটি সাময়িকভাবে স্থগিত করা হয়েছে। (Your account has been suspended)',
      );
    }

    // Check temporary account lock
    if (userWithSecret.locked_until && new Date(userWithSecret.locked_until) > new Date()) {
      const remainingMins = Math.max(
        1,
        Math.ceil((new Date(userWithSecret.locked_until).getTime() - Date.now()) / 60000),
      );
      throw new HttpException(
        `অতিরিক্ত ভুল পাসওয়ার্ডের কারণে অ্যাকাউন্টটি সাময়িকভাবে লক করা হয়েছে। দয়া করে ${remainingMins} মিনিট পর চেষ্টা করুন। (Account temporarily locked; try again in ${remainingMins} minute(s))`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const isValid = await verifyPassword(password, userWithSecret.password_hash);
    if (!isValid) {
      const lockResult = await this.usersRepo.recordFailedLogin(
        userWithSecret.id,
        MAX_FAILED_LOGIN_ATTEMPTS,
        LOCK_DURATION_MINUTES,
      );
      if (lockResult?.locked_until && new Date(lockResult.locked_until) > new Date()) {
        throw new HttpException(
          `অতিরিক্ত ভুল পাসওয়ার্ডের কারণে অ্যাকাউন্টটি ${LOCK_DURATION_MINUTES} মিনিটের জন্য লক করা হয়েছে। (Too many failed attempts; account locked for ${LOCK_DURATION_MINUTES} minutes)`,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      throw new UnauthorizedException(INVALID_CREDENTIALS_MESSAGE);
    }

    // Clear failed attempts on successful login
    if (userWithSecret.failed_login_attempts > 0 || userWithSecret.locked_until) {
      await this.usersRepo.resetFailedLogins(userWithSecret.id);
    }

    const safeUser = this.sanitizeUser(userWithSecret);
    const tokens = this.generateTokens(safeUser);

    return {
      user: safeUser,
      isNewUser: false,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  }

  // ==========================================================================
  // 4. Account Recovery (username + one-time recovery code + new password)
  // ==========================================================================
  async recover(
    dto: { username: string; recovery_code: string; new_password: string },
    clientIp: string,
  ) {
    const lowerUsername = (dto.username || '').trim().toLowerCase();

    const ipRl = await this.authRepo.checkAndIncrementRateLimit(
      `rl:recover:ip:${clientIp}`,
      15,
      900,
    );
    if (!ipRl.allowed) {
      throw new HttpException(
        `অতিরিক্ত রিকভারি চেষ্টা করা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন। (Too many recovery attempts)`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const userRl = await this.authRepo.checkAndIncrementRateLimit(
      `rl:recover:u:${lowerUsername}`,
      10,
      900,
    );
    if (!userRl.allowed) {
      throw new HttpException(
        `অতিরিক্ত রিকভারি চেষ্টা করা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন। (Too many recovery attempts)`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // Validate new password strength first
    validatePasswordStrength(dto.new_password, lowerUsername);

    const user = await this.usersRepo.getUserByUsernameWithSecret(lowerUsername);
    if (!user || user.is_banned) {
      await verifyPassword(dto.recovery_code || '', DUMMY_PASSWORD_HASH);
      throw new UnauthorizedException(
        'অবৈধ ইউজারনেম অথবা রিকভারি কোড (Invalid username or recovery code)',
      );
    }

    const unusedCodes = await this.authRepo.getUnusedRecoveryCodes(user.id);
    let matchedCodeId: string | null = null;
    for (const rc of unusedCodes) {
      const ok = await verifyRecoveryCode(dto.recovery_code, rc.code_hash);
      if (ok) {
        matchedCodeId = rc.id;
        break;
      }
    }

    if (!matchedCodeId) {
      throw new UnauthorizedException(
        'অবৈধ ইউজারনেম অথবা রিকভারি কোড (Invalid username or recovery code)',
      );
    }

    // Consume the one-time code, set the new password hash, and increment token_version (revokes all sessions)
    await this.authRepo.markRecoveryCodeUsed(matchedCodeId);
    const newHash = await hashPassword(dto.new_password);
    await this.usersRepo.updatePasswordAndRevokeSessions(user.id, newHash);

    this.logger.log(`Account recovered and all sessions revoked for user ${user.id}`);

    return {
      success: true,
      message:
        'পাসওয়ার্ড সফলভাবে পরিবর্তন করা হয়েছে। অনুগ্রহ করে নতুন পাসওয়ার্ড দিয়ে লগইন করুন। (Password reset successful. Please log in with your new password.)',
    };
  }

  // ==========================================================================
  // 5. JWT Token Generation, Refresh & Logout
  // ==========================================================================
  generateTokens(user: any) {
    const tokenVersion = user.token_version ?? 1;
    const payload = {
      sub: user.id,
      username: user.username,
      role: user.role,
      token_version: tokenVersion,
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

  async refreshToken(refreshToken: string) {
    if (!refreshToken) {
      throw new UnauthorizedException('রিফ্রেশ টোকেন পাওয়া যায়নি (Refresh token missing)');
    }

    try {
      const payload = this.jwtService.verify(refreshToken, {
        secret: this.jwtRefreshSecret,
      });

      const user = await this.usersRepo.getUserById(payload.sub);
      if (!user || user.is_banned) {
        throw new UnauthorizedException('ব্যবহারকারী পাওয়া যায়নি অথবা স্থগিত করা হয়েছে');
      }

      const currentVersion = user.token_version ?? 1;
      if (payload.token_version === undefined || payload.token_version !== currentVersion) {
        throw new UnauthorizedException('টোকেনটি বাতিল করা হয়েছে (Token has been revoked)');
      }

      return this.generateTokens(user);
    } catch (err) {
      if (err instanceof UnauthorizedException) {
        throw err;
      }
      throw new UnauthorizedException('অবৈধ বা মেয়াদোত্তীর্ণ রিফ্রেশ টোকেন');
    }
  }

  async logout(userId: string) {
    await this.usersRepo.incrementTokenVersion(userId);
    return { success: true };
  }
}
