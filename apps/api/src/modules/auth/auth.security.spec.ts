import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as request from 'supertest';
import * as cookieParser from 'cookie-parser';
import * as fs from 'fs';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { AppModule } from '../../app.module';
import { ResponseInterceptor } from '../../common/response.interceptor';
import { HttpExceptionFilter } from '../../common/http-exception.filter';
import { JwtStrategy } from '../../common/jwt.strategy';
import { PrismaService } from '../../common/prisma.service';
import { createTestPrismaService } from '../../test/test-db.helper';
import { validateEnvironmentOrExit } from '../../common/env.validation';
import { UsersRepository } from '../users/users.repository';
import { AuthRepository } from './auth.repository';
import { AuthService } from './auth.service';
import { EmailService } from '../email/email.service';
import { BrevoEmailProvider } from '../email/brevo-email.provider';

const TEST_ACCESS_SECRET = 'test_access_secret_minimum_32_characters_long_2026';
const TEST_REFRESH_SECRET = 'test_refresh_secret_minimum_32_characters_long_2026';

describe('Auth Security Hardening (Issues 1-7)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let usersRepo: UsersRepository;
  let authRepo: AuthRepository;
  let authService: AuthService;
  let emailService: EmailService;

  const runSuffix = uuidv4().slice(0, 6);
  const createdUserIds: string[] = [];
  const createdEmails: string[] = [];
  const originalEnv = { ...process.env };

  async function createIsolatedUser(tag: string, role: 'buyer' | 'seller' | 'admin' = 'buyer') {
    const email = `authsec_${tag}_${runSuffix}@test.local`;
    const user = await prisma.user.create({
      data: {
        id: `u-authsec-${tag}-${runSuffix}`,
        email,
        username: `as_${tag}_${runSuffix}`.slice(0, 20),
        name: `AuthSec ${tag}`,
        role,
        email_verified_at: new Date(),
        token_version: 1,
      },
    });
    createdUserIds.push(user.id);
    createdEmails.push(email);
    return user;
  }

  beforeAll(async () => {
    process.env.NODE_ENV = 'development';
    process.env.ALLOW_DEV_CODE = 'true';
    process.env.JWT_ACCESS_SECRET = TEST_ACCESS_SECRET;
    process.env.JWT_REFRESH_SECRET = TEST_REFRESH_SECRET;

    prisma = await createTestPrismaService();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();

    app = moduleFixture.createNestApplication();
    const expressApp = app.getHttpAdapter().getInstance();
    expressApp.set('trust proxy', false);

    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    app.useGlobalInterceptors(new ResponseInterceptor());
    app.useGlobalFilters(new HttpExceptionFilter());

    await app.init();
    await prisma.authRateLimit.deleteMany({ where: { key: { startsWith: 'rl:ip:' } } }).catch(() => {});

    usersRepo = app.get(UsersRepository);
    authRepo = app.get(AuthRepository);
    authService = app.get(AuthService);
    emailService = app.get(EmailService);
    jest.spyOn(emailService, 'sendVerificationCode').mockResolvedValue(true);
  }, 30000);

  afterAll(async () => {
    if (createdEmails.length > 0) {
      await prisma.emailVerification
        .deleteMany({ where: { email: { in: createdEmails } } })
        .catch(() => {});
      await prisma.authRateLimit
        .deleteMany({ where: { key: { in: createdEmails.map((e) => `rl:email:${e}`) } } })
        .catch(() => {});
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    }
    await app.close();
    await prisma.$disconnect();
    process.env = originalEnv;
  }, 30000);

  async function loginViaEmail(email: string) {
    const reqRes = await request(app.getHttpServer())
      .post('/auth/login/request-code')
      .send({ identifier: email })
      .expect(200);
    const code = reqRes.body.data.dev_code;
    const verifyRes = await request(app.getHttpServer())
      .post('/auth/login/verify-code')
      .send({ identifier: email, code })
      .expect(200);
    return {
      accessToken: verifyRes.body.data.accessToken as string,
      refreshToken: verifyRes.body.data.refreshToken as string,
      cookies: verifyRes.headers['set-cookie'],
      user: verifyRes.body.data.user,
    };
  }

  describe('Issue 1: Remove legacy phone-OTP routes & hardcoded numbers', () => {
    it('returns 404 for POST /auth/otp/request and POST /auth/otp/verify', async () => {
      await request(app.getHttpServer())
        .post('/auth/otp/request')
        .send({ phone: '01700000000' })
        .expect(404);

      await request(app.getHttpServer())
        .post('/auth/otp/verify')
        .send({ phone: '01700000000', code: '123456' })
        .expect(404);
    });

    it('removes hardcoded phone numbers and 123456 from seed-admin.ts and seed.ts', () => {
      const seedAdminPath = path.resolve(__dirname, '../../../prisma/seed/seed-admin.ts');
      const seedPath = path.resolve(__dirname, '../../../prisma/seed/seed.ts');
      const seedAdminSrc = fs.readFileSync(seedAdminPath, 'utf8');
      const seedSrc = fs.readFileSync(seedPath, 'utf8');

      expect(seedAdminSrc).not.toContain('+8801700000000');
      expect(seedAdminSrc).not.toContain('ADMIN_PHONE');
      expect(seedAdminSrc).toContain('ADMIN_EMAIL');
      expect(seedAdminSrc).not.toContain("'admin@boihat.com'");

      expect(seedSrc).not.toContain("'123456'");
      expect(seedSrc).not.toContain('+8801700000000');
    });
  });

  describe('Issue 2: PATCH /users/me strict whitelist & privilege escalation defense', () => {
    it('allows updating whitelisted profile fields and rejects role, is_banned, token_version', async () => {
      const testUser = await createIsolatedUser('patchme', 'buyer');
      const { accessToken, user } = await loginViaEmail(testUser.email!);

      const okRes = await request(app.getHttpServer())
        .patch('/users/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ name: 'Sabbir Updated', city: 'Chattogram' })
        .expect(200);

      expect(okRes.body.data.name).toBe('Sabbir Updated');
      expect(okRes.body.data.city).toBe('Chattogram');

      await request(app.getHttpServer())
        .patch('/users/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ role: 'admin' })
        .expect(400);

      await request(app.getHttpServer())
        .patch('/users/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ is_banned: true })
        .expect(400);

      await request(app.getHttpServer())
        .patch('/users/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ token_version: 999 })
        .expect(400);

      const stored = await usersRepo.getUserById(user.id);
      expect(stored.role).toBe('buyer');
      expect(stored.is_banned).toBe(false);
      expect(stored.token_version ?? 1).not.toBe(999);
    });
  });

  describe('Issue 3: Never leak dev_otp/dev_code in production & OTP_DEV_MODE default false', () => {
    it('never returns dev_code or dev_otp when NODE_ENV=production even if ALLOW_DEV_CODE/OTP_DEV_MODE=true', async () => {
      const prodTarget = await createIsolatedUser('prodlogin', 'seller');
      const prevEnv = process.env.NODE_ENV;

      const prodConfig = new ConfigService({
        NODE_ENV: 'production',
        ALLOW_DEV_CODE: 'true',
        OTP_DEV_MODE: 'true',
        JWT_ACCESS_SECRET: TEST_ACCESS_SECRET,
        JWT_REFRESH_SECRET: TEST_REFRESH_SECRET,
      });
      const mockBrevo = new BrevoEmailProvider(prodConfig);
      const localEmail = new EmailService(prodConfig, mockBrevo);
      jest.spyOn(localEmail, 'sendVerificationCode').mockResolvedValue(true);

      const prodAuth = new AuthService(usersRepo, authRepo, new JwtService(), prodConfig, localEmail);
      const signupEmail = `prod_${runSuffix}@test.local`;
      createdEmails.push(signupEmail);

      process.env.NODE_ENV = 'production';
      try {
        const signupRes = await prodAuth.requestSignupCode(
          { name: 'Prod User', username: `prod_${runSuffix}`.slice(0, 20), email: signupEmail },
          `10.99.${runSuffix}.1`,
        );
        expect(signupRes.dev_code).toBeUndefined();
        expect((signupRes as any).dev_otp).toBeUndefined();

        const loginRes = await prodAuth.requestLoginCode(
          { identifier: prodTarget.email! },
          `10.99.${runSuffix}.2`,
        );
        expect(loginRes.dev_code).toBeUndefined();
        expect((loginRes as any).dev_otp).toBeUndefined();
      } finally {
        process.env.NODE_ENV = prevEnv;
      }
    });

    it('defaults OTP_DEV_MODE to false in docker-compose.yml', () => {
      const composePath = path.resolve(__dirname, '../../../../../docker-compose.yml');
      const composeSrc = fs.readFileSync(composePath, 'utf8');
      expect(composeSrc).not.toContain('OTP_DEV_MODE:-true');
    });
  });

  describe('Issue 4: No hardcoded JWT secret fallbacks & startup validation', () => {
    it('JwtStrategy throws when JWT secret is missing or shorter than 32 chars', () => {
      const prevAccess = process.env.JWT_ACCESS_SECRET;
      const prevJwtSecret = process.env.JWT_SECRET;
      try {
        delete process.env.JWT_ACCESS_SECRET;
        delete process.env.JWT_SECRET;
        const emptyConfig = new ConfigService({});
        expect(() => new JwtStrategy(emptyConfig, usersRepo)).toThrow();

        const shortConfig = new ConfigService({ JWT_ACCESS_SECRET: 'too_short_secret' });
        expect(() => new JwtStrategy(shortConfig, usersRepo)).toThrow();
      } finally {
        process.env.JWT_ACCESS_SECRET = prevAccess;
        if (prevJwtSecret !== undefined) process.env.JWT_SECRET = prevJwtSecret;
      }
    });

    it('AuthService throws when JWT secrets are missing or shorter than 32 chars', () => {
      const prevAccess = process.env.JWT_ACCESS_SECRET;
      const prevRefresh = process.env.JWT_REFRESH_SECRET;
      const prevJwtSecret = process.env.JWT_SECRET;
      try {
        delete process.env.JWT_ACCESS_SECRET;
        delete process.env.JWT_REFRESH_SECRET;
        delete process.env.JWT_SECRET;
        const emptyConfig = new ConfigService({});
        expect(
          () => new AuthService(usersRepo, authRepo, new JwtService(), emptyConfig, emailService),
        ).toThrow();

        const shortConfig = new ConfigService({
          JWT_ACCESS_SECRET: 'short_access',
          JWT_REFRESH_SECRET: 'short_refresh',
        });
        expect(
          () => new AuthService(usersRepo, authRepo, new JwtService(), shortConfig, emailService),
        ).toThrow();
      } finally {
        process.env.JWT_ACCESS_SECRET = prevAccess;
        process.env.JWT_REFRESH_SECRET = prevRefresh;
        if (prevJwtSecret !== undefined) process.env.JWT_SECRET = prevJwtSecret;
      }
    });

    it('validateEnvironmentOrExit fails when JWT secrets are missing or < 32 chars even in development', () => {
      const prevNodeEnv = process.env.NODE_ENV;
      const prevAccess = process.env.JWT_ACCESS_SECRET;
      const prevRefresh = process.env.JWT_REFRESH_SECRET;
      const prevJwtSecret = process.env.JWT_SECRET;
      const exitSpy = jest.spyOn(process, 'exit').mockImplementation((() => {
        throw new Error('PROCESS_EXIT_CALLED');
      }) as never);

      try {
        process.env.NODE_ENV = 'development';
        delete process.env.JWT_ACCESS_SECRET;
        delete process.env.JWT_REFRESH_SECRET;
        delete process.env.JWT_SECRET;

        expect(() => validateEnvironmentOrExit()).toThrow('PROCESS_EXIT_CALLED');

        process.env.JWT_ACCESS_SECRET = 'short_key_under_32';
        process.env.JWT_REFRESH_SECRET = 'another_short_key';
        expect(() => validateEnvironmentOrExit()).toThrow('PROCESS_EXIT_CALLED');
      } finally {
        exitSpy.mockRestore();
        process.env.NODE_ENV = prevNodeEnv;
        process.env.JWT_ACCESS_SECRET = prevAccess;
        process.env.JWT_REFRESH_SECRET = prevRefresh;
        if (prevJwtSecret !== undefined) process.env.JWT_SECRET = prevJwtSecret;
      }
    });

    it('docker-compose.yml does not contain hardcoded JWT secret fallbacks', () => {
      const composePath = path.resolve(__dirname, '../../../../../docker-compose.yml');
      const composeSrc = fs.readFileSync(composePath, 'utf8');
      expect(composeSrc).not.toContain('super_secret_jwt_access_key');
      expect(composeSrc).not.toContain('super_secret_jwt_refresh_key');
    });
  });

  describe('Issue 5: Revocable refresh tokens, token_version check, logout & rotation', () => {
    it('revokes access and refresh tokens on logout by incrementing token_version', async () => {
      const logoutUser = await createIsolatedUser('logout', 'seller');
      const { accessToken, refreshToken } = await loginViaEmail(logoutUser.email!);

      await request(app.getHttpServer())
        .get('/users/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      await request(app.getHttpServer())
        .post('/auth/logout')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      await request(app.getHttpServer())
        .get('/users/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(401);

      await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken })
        .expect(401);
    });

    it('rotates refresh tokens on refresh and invalidates the old refresh token', async () => {
      const rotateUser = await createIsolatedUser('rotate', 'seller');
      const { refreshToken: firstRefresh } = await loginViaEmail(rotateUser.email!);

      const refreshRes = await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: firstRefresh })
        .expect(200);

      const secondRefresh = refreshRes.body.data.refreshToken;
      expect(secondRefresh).toBeTruthy();
      expect(secondRefresh).not.toBe(firstRefresh);

      await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: firstRefresh })
        .expect(401);

      await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: secondRefresh })
        .expect(200);
    });
  });

  describe('Issue 6: Stop trusting x-forwarded-for directly', () => {
    it('ignores spoofed X-Forwarded-For header when trust proxy is disabled', async () => {
      const spy = jest.spyOn(authService, 'checkUsernameAvailable');
      spy.mockClear();

      await request(app.getHttpServer())
        .get('/auth/username-available?u=valid_user_ip_test')
        .set('X-Forwarded-For', '1.2.3.4')
        .expect(200);

      expect(spy).toHaveBeenCalled();
      const passedIp = spy.mock.calls[0][1];
      expect(passedIp).not.toBe('1.2.3.4');
      spy.mockRestore();
    });
  });

  describe('Issue 7: RefreshTokenDto optional body with cookie fallback', () => {
    it('accepts POST /auth/refresh with empty body when refreshToken cookie is present', async () => {
      const cookieUser = await createIsolatedUser('cookie', 'admin');
      const { refreshToken } = await loginViaEmail(cookieUser.email!);

      const res = await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', [`refreshToken=${refreshToken}`])
        .send({})
        .expect(200);

      expect(res.body.data.accessToken).toBeTruthy();
      expect(res.body.data.refreshToken).toBeTruthy();
    });
  });
});
