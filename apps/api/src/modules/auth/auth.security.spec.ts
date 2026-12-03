import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import * as cookieParser from 'cookie-parser';
import { AppModule } from '../../app.module';
import { ResponseInterceptor } from '../../common/response.interceptor';
import { HttpExceptionFilter } from '../../common/http-exception.filter';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../common/prisma.service';
import { createTestPrismaService } from '../../test/test-db.helper';
import { v4 as uuidv4 } from 'uuid';

const TEST_ACCESS_SECRET = 'test_access_secret_minimum_32_characters_long_2026';
const TEST_REFRESH_SECRET = 'test_refresh_secret_minimum_32_characters_long_2026';

describe('Auth Security Hardening (Username + Password + Recovery)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const createdUsernames: string[] = [];

  const originalEnv = { ...process.env };

  beforeAll(async () => {
    process.env.NODE_ENV = 'development';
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
  }, 30000);

  afterAll(async () => {
    if (createdUsernames.length > 0) {
      await prisma.user
        .deleteMany({ where: { username: { in: createdUsernames } } })
        .catch(() => {});
    }
    await app.close();
    await prisma.$disconnect();
    process.env = originalEnv;
  }, 30000);

  it('signup returns 8 recovery codes once, never exposes password_hash, and allows login + refresh + logout', async () => {
    const uname = `sec_${uuidv4().slice(0, 8)}`;
    createdUsernames.push(uname);

    const signupRes = await request(app.getHttpServer())
      .post('/auth/signup')
      .send({
        full_name: 'Security Test User',
        username: uname,
        password: 'StrongPassword!2026',
      })
      .expect(201);

    const data = signupRes.body.data;
    expect(data.user.username).toBe(uname);
    expect(data.user.password_hash).toBeUndefined();
    expect(data.recovery_codes).toHaveLength(8);
    expect(data.accessToken).toBeDefined();
    expect(data.refreshToken).toBeDefined();

    // Refresh works
    const refreshRes = await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refreshToken: data.refreshToken })
      .expect(200);
    expect(refreshRes.body.data.accessToken).toBeDefined();

    // Logout revokes token_version
    await request(app.getHttpServer())
      .post('/auth/logout')
      .set('Authorization', `Bearer ${data.accessToken}`)
      .expect(200);

    // Old refresh token is now rejected
    await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refreshToken: data.refreshToken })
      .expect(401);
  });

  it('recovery code works once, resets password, and revokes existing sessions', async () => {
    const uname = `rec_${uuidv4().slice(0, 8)}`;
    createdUsernames.push(uname);

    const signupRes = await request(app.getHttpServer())
      .post('/auth/signup')
      .send({
        full_name: 'Recovery Test User',
        username: uname,
        password: 'InitialPassword!99',
      })
      .expect(201);

    const { recovery_codes, refreshToken } = signupRes.body.data;
    const firstCode = recovery_codes[0];

    await request(app.getHttpServer())
      .post('/auth/recover')
      .send({
        username: uname,
        recovery_code: firstCode,
        new_password: 'RecoveredPassword!88',
      })
      .expect(200);

    // Same recovery code cannot be reused
    await request(app.getHttpServer())
      .post('/auth/recover')
      .send({
        username: uname,
        recovery_code: firstCode,
        new_password: 'AnotherPassword!77',
      })
      .expect(401);

    // Old session revoked
    await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refreshToken })
      .expect(401);

    // New password works
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ username: uname, password: 'RecoveredPassword!88' })
      .expect(200);
  });

  it('locks account after 5 failed login attempts and allows admin password reset', async () => {
    const uname = `lck_${uuidv4().slice(0, 8)}`;
    const adminUname = `adm_${uuidv4().slice(0, 8)}`;
    createdUsernames.push(uname, adminUname);

    const signupRes = await request(app.getHttpServer())
      .post('/auth/signup')
      .send({
        full_name: 'Lockout User',
        username: uname,
        password: 'CorrectPassword!55',
      })
      .expect(201);
    const userId = signupRes.body.data.user.id;

    // 4 failures -> 401
    for (let i = 0; i < 4; i++) {
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ username: uname, password: 'WrongPassword!11' })
        .expect(401);
    }

    // 5th failure -> 429 locked
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ username: uname, password: 'WrongPassword!11' })
      .expect(429);

    // Admin resets password -> unlocks and revokes sessions
    const admin = await prisma.user.create({
      data: {
        name: 'Admin Tester',
        username: adminUname,
        role: 'admin',
        token_version: 1,
      },
    });
    const jwtService = app.get(JwtService);
    const adminToken = jwtService.sign(
      { sub: admin.id, username: adminUname, role: 'admin', token_version: 1 },
      { secret: TEST_ACCESS_SECRET, expiresIn: '1h' },
    );

    await request(app.getHttpServer())
      .post(`/admin/users/${userId}/reset-password`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ new_password: 'AdminResetPassword!99' })
      .expect(201);

    // User can now log in with admin-reset password
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ username: uname, password: 'AdminResetPassword!99' })
      .expect(200);
  });
});
