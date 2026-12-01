import { v4 as uuidv4 } from 'uuid';
import { AuthService } from './auth.service';
import { AuthRepository } from './auth.repository';
import { UsersRepository } from '../users/users.repository';
import { PrismaService } from '../../common/prisma.service';
import { createTestPrismaService } from '../../test/test-db.helper';
import { EmailService } from '../email/email.service';
import { BrevoEmailProvider } from '../email/brevo-email.provider';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import {
  BadRequestException,
  ConflictException,
  HttpException,
} from '@nestjs/common';

describe('AuthService (Email-Verified Account System)', () => {
  let authService: AuthService;
  let prisma: PrismaService;
  let usersRepo: UsersRepository;
  let authRepo: AuthRepository;
  let jwtService: JwtService;
  let configService: ConfigService;
  let emailService: EmailService;

  const runSuffix = uuidv4().slice(0, 6);
  const createdEmails: string[] = [];
  const createdIps: string[] = [];

  function uniqueIp(tag: string) {
    const ip = `10.${runSuffix}.${tag}`;
    createdIps.push(ip);
    return ip;
  }

  function uniqueEmail(prefix: string) {
    const email = `${prefix}.${runSuffix}@test.boihat.local`;
    createdEmails.push(email.toLowerCase());
    return email;
  }

  function uniqueUsername(prefix: string) {
    return `${prefix}_${runSuffix}`.slice(0, 20);
  }

  let existingAdminEmail: string;
  let existingAdminUsername: string;
  let existingSellerEmail: string;
  let existingSellerUsername: string;

  beforeAll(async () => {
    process.env.NODE_ENV = 'development';
    process.env.ALLOW_DEV_CODE = 'true';

    prisma = await createTestPrismaService();
    usersRepo = new UsersRepository(prisma);
    authRepo = new AuthRepository(prisma);

    jwtService = new JwtService();
    configService = new ConfigService({
      NODE_ENV: 'development',
      ALLOW_DEV_CODE: 'true',
      OTP_DEV_MODE: 'false',
      JWT_ACCESS_SECRET: 'test_access_secret_minimum_32_characters_2026',
      JWT_REFRESH_SECRET: 'test_refresh_secret_minimum_32_characters_2026',
    });

    const mockBrevo = new BrevoEmailProvider(configService);
    emailService = new EmailService(configService, mockBrevo);
    emailService.onModuleInit();
    jest.spyOn(emailService, 'sendVerificationCode').mockResolvedValue(true);

    authService = new AuthService(usersRepo, authRepo, jwtService, configService, emailService);

    existingAdminEmail = uniqueEmail('existing_admin');
    existingAdminUsername = uniqueUsername('adm');
    existingSellerEmail = uniqueEmail('existing_seller');
    existingSellerUsername = uniqueUsername('slr');

    await prisma.user.createMany({
      data: [
        {
          id: `u-auth-adm-${runSuffix}`,
          email: existingAdminEmail,
          username: existingAdminUsername,
          name: 'Existing Admin',
          role: 'admin',
          email_verified_at: new Date(),
        },
        {
          id: `u-auth-slr-${runSuffix}`,
          email: existingSellerEmail,
          username: existingSellerUsername,
          name: 'Existing Seller',
          role: 'seller',
          email_verified_at: new Date(),
        },
      ],
    });
  }, 30000);

  afterAll(async () => {
    if (createdEmails.length > 0) {
      await prisma.emailVerification
        .deleteMany({ where: { email: { in: createdEmails } } })
        .catch(() => {});
      await prisma.user
        .deleteMany({ where: { email: { in: createdEmails } } })
        .catch(() => {});
    }
    if (createdIps.length > 0) {
      await prisma.authRateLimit
        .deleteMany({
          where: {
            OR: [
              { key: { in: createdIps.map((ip) => `rl:ip:${ip}`) } },
              { key: { in: createdIps.map((ip) => `rl:uname:${ip}`) } },
              { key: { in: createdEmails.map((e) => `rl:email:${e}`) } },
            ],
          },
        })
        .catch(() => {});
    }
    await prisma.$disconnect();
  }, 30000);

  describe('Username Availability', () => {
    it('should return available: true for a valid unused username', async () => {
      const uname = uniqueUsername('novel');
      const res = await authService.checkUsernameAvailable(uname, uniqueIp('u1'));
      expect(res.available).toBe(true);
      expect(res.username).toBe(uname);
    });

    it('should reject usernames shorter than 3 or longer than 20 characters', async () => {
      const shortRes = await authService.checkUsernameAvailable('ab', uniqueIp('u2'));
      expect(shortRes.available).toBe(false);

      const longRes = await authService.checkUsernameAvailable(
        'a_very_long_username_exceeding_twenty',
        uniqueIp('u3'),
      );
      expect(longRes.available).toBe(false);
    });

    it('should reject usernames that do not start with a letter', async () => {
      const res = await authService.checkUsernameAvailable('123reader', uniqueIp('u4'));
      expect(res.available).toBe(false);
      expect(res.message).toContain('ইংরেজি অক্ষর দিয়ে শুরু');
    });

    it('should reject consecutive dots or underscores', async () => {
      const dotRes = await authService.checkUsernameAvailable('user..name', uniqueIp('u5'));
      expect(dotRes.available).toBe(false);

      const underscoreRes = await authService.checkUsernameAvailable('user__name', uniqueIp('u6'));
      expect(underscoreRes.available).toBe(false);
    });

    it('should block reserved system usernames', async () => {
      const res = await authService.checkUsernameAvailable('admin', uniqueIp('u7'));
      expect(res.available).toBe(false);
      expect(res.message).toContain('সংরক্ষিত');
    });

    it('should return available: false with suggestions when username is taken', async () => {
      const res = await authService.checkUsernameAvailable(existingAdminUsername, uniqueIp('u8'));
      expect(res.available).toBe(false);
      expect(res.suggestions).toBeDefined();
      expect(res.suggestions!.length).toBeGreaterThanOrEqual(1);
      expect(res.suggestions!.length).toBeLessThanOrEqual(3);
    });
  });

  describe('Signup Flow', () => {
    it('should send code and include dev_code when NODE_ENV=development and ALLOW_DEV_CODE=true', async () => {
      const res = await authService.requestSignupCode(
        {
          name: 'Rahim Uddin (রহিম উদ্দিন)',
          username: uniqueUsername('rahim'),
          email: uniqueEmail('rahim'),
        },
        uniqueIp('s1'),
      );

      expect(res.expires_in_seconds).toBe(300);
      expect(res.resend_cooldown_seconds).toBe(60);
      expect(res.dev_code).toBeDefined();
      expect(res.dev_code).toHaveLength(6);
    });

    it('should NOT include dev_code when ALLOW_DEV_CODE is false', async () => {
      process.env.ALLOW_DEV_CODE = 'false';
      process.env.OTP_DEV_MODE = 'false';
      const prodConfig = new ConfigService({
        NODE_ENV: 'development',
        ALLOW_DEV_CODE: 'false',
        OTP_DEV_MODE: 'false',
        JWT_ACCESS_SECRET: 'test_access_secret_minimum_32_characters_2026',
        JWT_REFRESH_SECRET: 'test_refresh_secret_minimum_32_characters_2026',
      });
      const prodAuth = new AuthService(usersRepo, authRepo, jwtService, prodConfig, emailService);

      const res = await prodAuth.requestSignupCode(
        {
          name: 'Karim Rahman',
          username: uniqueUsername('karim'),
          email: uniqueEmail('karim'),
        },
        uniqueIp('s2'),
      );

      expect(res.dev_code).toBeUndefined();
      process.env.ALLOW_DEV_CODE = 'true';
    });

    it('should verify code, create user with lowercase unique fields, and return JWT tokens', async () => {
      const uname = uniqueUsername('anika');
      const emailLower = uniqueEmail('anika');
      const signupRes = await authService.requestSignupCode(
        {
          name: 'Anika Tabassum',
          username: uname,
          email: emailLower.toUpperCase(),
        },
        uniqueIp('s3'),
      );

      const verifyRes = await authService.verifySignupCode({
        email: emailLower,
        code: signupRes.dev_code!,
      });

      expect(verifyRes.isNewUser).toBe(true);
      expect(verifyRes.user.name).toBe('Anika Tabassum');
      expect(verifyRes.user.username).toBe(uname);
      expect(verifyRes.user.email).toBe(emailLower);
      expect(verifyRes.accessToken).toBeDefined();
      expect(verifyRes.refreshToken).toBeDefined();

      const stored = await usersRepo.getUserByEmail(emailLower);
      expect(stored).toBeDefined();
      expect(stored!.email_verified_at).toBeDefined();
    });

    it('should enforce 60-second resend cooldown per email', async () => {
      const email = uniqueEmail('cooldown');
      const uname = uniqueUsername('cool');
      const ip = uniqueIp('s4');
      await authService.requestSignupCode({ name: 'Cooldown User', username: uname, email }, ip);

      await expect(
        authService.requestSignupCode({ name: 'Cooldown User', username: uname, email }, ip),
      ).rejects.toThrow(HttpException);
    });

    it('should reject invalid verification code and increment attempts', async () => {
      const email = uniqueEmail('attempt');
      await authService.requestSignupCode(
        { name: 'Attempt User', username: uniqueUsername('att'), email },
        uniqueIp('s5'),
      );

      await expect(
        authService.verifySignupCode({ email, code: '000000' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should lock and invalidate code after 5 consecutive wrong attempts', async () => {
      const email = uniqueEmail('maxatt');
      const res = await authService.requestSignupCode(
        { name: 'Max Attempts User', username: uniqueUsername('maxa'), email },
        uniqueIp('s6'),
      );
      const validCode = res.dev_code!;

      for (let i = 0; i < 5; i++) {
        try {
          await authService.verifySignupCode({ email, code: '999999' });
        } catch (_) {}
      }

      await expect(
        authService.verifySignupCode({ email, code: validCode }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject expired verification code (>5 minutes)', async () => {
      const email = uniqueEmail('expiry');
      const res = await authService.requestSignupCode(
        { name: 'Expiry User', username: uniqueUsername('exp'), email },
        uniqueIp('s7'),
      );
      const code = res.dev_code!;

      const active = await authRepo.findActiveVerification(email, 'signup');
      await prisma.emailVerification.update({
        where: { id: active!.id },
        data: { expires_at: new Date(Date.now() - 1000) },
      });

      await expect(
        authService.verifySignupCode({ email, code }),
      ).rejects.toThrow('মেয়াদ শেষ হয়ে গেছে');
    });

    it('should prevent signup if email is already registered', async () => {
      await expect(
        authService.requestSignupCode(
          { name: 'Fake Admin', username: uniqueUsername('fkadm'), email: existingAdminEmail },
          uniqueIp('s8'),
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('should prevent signup if username is already taken', async () => {
      await expect(
        authService.requestSignupCode(
          { name: 'Seller Clone', username: existingSellerUsername, email: uniqueEmail('clone') },
          uniqueIp('s9'),
        ),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('Race Condition & Concurrency Safety', () => {
    it('should handle race condition when two requests attempt to register identical username concurrently', async () => {
      const racingUname = uniqueUsername('raceu');
      const email1 = uniqueEmail('raceu1');
      const email2 = uniqueEmail('raceu2');

      const results = await Promise.allSettled([
        usersRepo.createUserFromVerification({
          name: 'Concurrent User 1',
          username: racingUname,
          email: email1,
        }),
        usersRepo.createUserFromVerification({
          name: 'Concurrent User 2',
          username: racingUname.toUpperCase(),
          email: email2,
        }),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(ConflictException);
    });

    it('should handle race condition when two requests attempt to register identical email concurrently', async () => {
      const racingEmail = uniqueEmail('racee');

      const results = await Promise.allSettled([
        usersRepo.createUserFromVerification({
          name: 'Concurrent Email 1',
          username: uniqueUsername('uniq1'),
          email: racingEmail,
        }),
        usersRepo.createUserFromVerification({
          name: 'Concurrent Email 2',
          username: uniqueUsername('uniq2'),
          email: racingEmail.toUpperCase(),
        }),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(ConflictException);
    });
  });

  describe('Login Flow', () => {
    it('should return identical generic response when user does NOT exist', async () => {
      const res = await authService.requestLoginCode(
        { identifier: `nonexistent.${runSuffix}@example.com` },
        uniqueIp('l1'),
      );

      expect(res.message).toContain('যদি এই ইমেইল বা ইউজারনেমে কোনো অ্যাকাউন্ট থাকে');
      expect(res.expires_in_seconds).toBe(300);
      expect(res.resend_cooldown_seconds).toBe(60);
      expect(res.dev_code).toBeUndefined();
    });

    it('should return generic response and dispatch code when user exists (by email or username)', async () => {
      const emailRes = await authService.requestLoginCode(
        { identifier: existingAdminEmail },
        uniqueIp('l2'),
      );
      expect(emailRes.message).toContain('যদি এই ইমেইল বা ইউজারনেমে কোনো অ্যাকাউন্ট থাকে');
      expect(emailRes.dev_code).toBeDefined();

      const usernameRes = await authService.requestLoginCode(
        { identifier: existingSellerUsername },
        uniqueIp('l3'),
      );
      expect(usernameRes.message).toContain('যদি এই ইমেইল বা ইউজারনেমে কোনো অ্যাকাউন্ট থাকে');
      expect(usernameRes.dev_code).toBeDefined();
    });

    it('should verify login code and return user with access and refresh tokens', async () => {
      const loginEmail = uniqueEmail('login_ok');
      await prisma.user.create({
        data: {
          id: `u-auth-lok-${runSuffix}`,
          email: loginEmail,
          username: uniqueUsername('lok'),
          name: 'Login User',
          role: 'buyer',
          email_verified_at: new Date(),
        },
      });

      const reqRes = await authService.requestLoginCode(
        { identifier: loginEmail },
        uniqueIp('l4'),
      );
      const verifyRes = await authService.verifyLoginCode({
        identifier: loginEmail,
        code: reqRes.dev_code!,
      });

      expect(verifyRes.isNewUser).toBe(false);
      expect(verifyRes.user.email).toBe(loginEmail);
      expect(verifyRes.accessToken).toBeDefined();
      expect(verifyRes.refreshToken).toBeDefined();
    });
  });

  describe('Production Environment Guard', () => {
    it('should refuse to start EmailService in production if Brevo API key is missing', () => {
      process.env.NODE_ENV = 'production';
      delete process.env.BREVO_API_KEY;

      const prodConfig = new ConfigService({
        NODE_ENV: 'production',
        EMAIL_PROVIDER: 'brevo',
      });
      const prodBrevo = new BrevoEmailProvider(prodConfig);
      const prodEmailService = new EmailService(prodConfig, prodBrevo);

      expect(() => prodEmailService.onModuleInit()).toThrow(
        /BREVO_API_KEY is required in production/i,
      );

      process.env.NODE_ENV = 'development';
    });
  });
});
