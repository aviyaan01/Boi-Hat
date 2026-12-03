import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import { AuthService } from './auth.service';
import { AuthRepository } from './auth.repository';
import { UsersRepository } from '../users/users.repository';
import { hashRecoveryCode } from './password-policy';

describe('AuthService (Username + Password + Recovery Codes)', () => {
  let service: AuthService;
  let usersRepo: jest.Mocked<UsersRepository>;
  let authRepo: jest.Mocked<AuthRepository>;
  let jwtService: JwtService;

  const mockConfig = {
    get: jest.fn((key: string) => {
      if (key === 'JWT_ACCESS_SECRET') return 'test_access_secret_minimum_32_characters_long_2026';
      if (key === 'JWT_REFRESH_SECRET') return 'test_refresh_secret_minimum_32_characters_long_2026';
      if (key === 'NODE_ENV') return 'test';
      return undefined;
    }),
  } as unknown as ConfigService;

  beforeEach(async () => {
    usersRepo = {
      isUsernameTaken: jest.fn().mockResolvedValue(false),
      getUserByUsername: jest.fn().mockResolvedValue(null),
      getUserByUsernameWithSecret: jest.fn().mockResolvedValue(null),
      getUserById: jest.fn().mockResolvedValue(null),
      createUserWithPassword: jest.fn(),
      updatePasswordAndRevokeSessions: jest.fn(),
      recordFailedLogin: jest.fn(),
      resetFailedLogins: jest.fn(),
      incrementTokenVersion: jest.fn(),
    } as any;

    authRepo = {
      checkAndIncrementRateLimit: jest.fn().mockResolvedValue({ allowed: true, remaining: 10 }),
      createRecoveryCodes: jest.fn().mockResolvedValue(undefined),
      getUnusedRecoveryCodes: jest.fn().mockResolvedValue([]),
      markRecoveryCodeUsed: jest.fn().mockResolvedValue(undefined),
    } as any;

    jwtService = new JwtService({});

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersRepository, useValue: usersRepo },
        { provide: AuthRepository, useValue: authRepo },
        { provide: JwtService, useValue: jwtService },
        { provide: ConfigService, useValue: mockConfig },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  describe('checkUsernameAvailable', () => {
    it('accepts valid 3-20 char lowercase letters, digits, and underscore', async () => {
      const res = await service.checkUsernameAvailable('Rahim_123', '127.0.0.1');
      expect(res).toEqual({
        available: true,
        username: 'rahim_123',
        message: expect.any(String),
      });
      // Must not leak extra user data
      expect(Object.keys(res).sort()).toEqual(['available', 'message', 'username']);
    });

    it('rejects dots, spaces, short names, and reserved usernames', async () => {
      const withDot = await service.checkUsernameAvailable('rahim.bd', '127.0.0.1');
      expect(withDot.available).toBe(false);

      const tooShort = await service.checkUsernameAvailable('ab', '127.0.0.1');
      expect(tooShort.available).toBe(false);

      const reserved = await service.checkUsernameAvailable('admin', '127.0.0.1');
      expect(reserved.available).toBe(false);
    });

    it('enforces IP rate limit on username availability check', async () => {
      authRepo.checkAndIncrementRateLimit.mockResolvedValueOnce({
        allowed: false,
        retryAfterSeconds: 45,
        remaining: 0,
      });
      await expect(service.checkUsernameAvailable('rahim_123', '127.0.0.1')).rejects.toThrow(
        HttpException,
      );
    });
  });

  describe('signup', () => {
    it('creates account, hashes password with bcrypt cost >= 12, returns 8 recovery codes once, and never exposes password_hash', async () => {
      let capturedHash = '';
      usersRepo.createUserWithPassword.mockImplementation(async (data) => {
        capturedHash = data.password_hash;
        return {
          id: 'u-1',
          name: data.name,
          username: data.username,
          role: 'buyer',
          token_version: 1,
          is_banned: false,
        } as any;
      });

      const res = await service.signup(
        {
          full_name: 'Rahim Uddin',
          username: 'Rahim_99',
          password: 'StrongPassword!99',
        },
        '10.0.0.1',
      );

      expect(res.user.username).toBe('rahim_99');
      expect((res.user as any).password_hash).toBeUndefined();
      expect(res.accessToken).toBeDefined();
      expect(res.refreshToken).toBeDefined();
      expect(res.recovery_codes).toHaveLength(8);
      expect(new Set(res.recovery_codes).size).toBe(8);

      // Verify bcrypt cost >= 12
      expect(capturedHash).toMatch(/^\$2[aby]\$(1[2-9]|[2-9]\d)\$/);
      expect(await bcrypt.compare('StrongPassword!99', capturedHash)).toBe(true);

      // Recovery codes stored only as hashes
      expect(authRepo.createRecoveryCodes).toHaveBeenCalledWith(
        'u-1',
        expect.arrayContaining([expect.stringMatching(/^\$2[aby]\$/)]),
      );
      const storedHashes = authRepo.createRecoveryCodes.mock.calls[0][1];
      expect(storedHashes).toHaveLength(8);
      for (const plain of res.recovery_codes) {
        expect(storedHashes).not.toContain(plain);
      }
    });

    it('rejects weak / common passwords and short passwords', async () => {
      await expect(
        service.signup(
          { full_name: 'Rahim Uddin', username: 'rahim_99', password: 'short' },
          '10.0.0.1',
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.signup(
          { full_name: 'Rahim Uddin', username: 'rahim_99', password: 'password123' },
          '10.0.0.1',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects duplicate username case-insensitively', async () => {
      usersRepo.isUsernameTaken.mockResolvedValueOnce(true);
      await expect(
        service.signup(
          { full_name: 'Rahim Uddin', username: 'Rahim_99', password: 'StrongPassword!99' },
          '10.0.0.1',
        ),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('login', () => {
    it('logs in with valid credentials and resets failed attempts', async () => {
      const hash = await bcrypt.hash('StrongPassword!99', 12);
      usersRepo.getUserByUsernameWithSecret.mockResolvedValueOnce({
        id: 'u-1',
        name: 'Rahim Uddin',
        username: 'rahim_99',
        role: 'buyer',
        token_version: 1,
        is_banned: false,
        password_hash: hash,
        failed_login_attempts: 2,
        locked_until: null,
      } as any);

      const res = await service.login(
        { username: 'RAHIM_99', password: 'StrongPassword!99' },
        '10.0.0.2',
      );
      expect(res.user.username).toBe('rahim_99');
      expect((res.user as any).password_hash).toBeUndefined();
      expect(res.accessToken).toBeDefined();
      expect(usersRepo.resetFailedLogins).toHaveBeenCalledWith('u-1');
    });

    it('returns identical generic error for unknown username and wrong password', async () => {
      usersRepo.getUserByUsernameWithSecret.mockResolvedValueOnce(null);
      let errUnknown = '';
      try {
        await service.login({ username: 'nobody_1', password: 'StrongPassword!99' }, '10.0.0.2');
      } catch (e: any) {
        expect(e).toBeInstanceOf(UnauthorizedException);
        errUnknown = e.message;
      }

      const hash = await bcrypt.hash('CorrectPassword!99', 12);
      usersRepo.getUserByUsernameWithSecret.mockResolvedValueOnce({
        id: 'u-1',
        username: 'rahim_99',
        role: 'buyer',
        token_version: 1,
        is_banned: false,
        password_hash: hash,
        failed_login_attempts: 0,
        locked_until: null,
      } as any);
      usersRepo.recordFailedLogin.mockResolvedValueOnce({
        failed_login_attempts: 1,
        locked_until: null,
      } as any);

      let errWrongPw = '';
      try {
        await service.login({ username: 'rahim_99', password: 'WrongPassword!99' }, '10.0.0.2');
      } catch (e: any) {
        expect(e).toBeInstanceOf(UnauthorizedException);
        errWrongPw = e.message;
      }

      expect(errUnknown).toBe(errWrongPw);
      expect(errUnknown).toMatch(/invalid username or password/i);
    });

    it('blocks login while account is temporarily locked', async () => {
      usersRepo.getUserByUsernameWithSecret.mockResolvedValueOnce({
        id: 'u-1',
        username: 'rahim_99',
        role: 'buyer',
        token_version: 1,
        is_banned: false,
        password_hash: 'hash',
        failed_login_attempts: 5,
        locked_until: new Date(Date.now() + 10 * 60 * 1000),
      } as any);

      await expect(
        service.login({ username: 'rahim_99', password: 'StrongPassword!99' }, '10.0.0.2'),
      ).rejects.toThrow(HttpException);
    });
  });

  describe('recover', () => {
    it('consumes a valid recovery code, updates password hash, and increments token_version', async () => {
      const codeHash = await hashRecoveryCode('ABCD-1234');
      usersRepo.getUserByUsernameWithSecret.mockResolvedValueOnce({
        id: 'u-1',
        username: 'rahim_99',
        role: 'buyer',
        token_version: 1,
        is_banned: false,
      } as any);
      authRepo.getUnusedRecoveryCodes.mockResolvedValueOnce([
        { id: 'rc-1', user_id: 'u-1', code_hash: codeHash, used_at: null },
      ] as any);
      usersRepo.updatePasswordAndRevokeSessions.mockResolvedValueOnce({
        id: 'u-1',
        username: 'rahim_99',
        token_version: 2,
      } as any);

      const res = await service.recover(
        {
          username: 'rahim_99',
          recovery_code: 'abcd-1234',
          new_password: 'BrandNewPassword!42',
        },
        '10.0.0.3',
      );

      expect(res.success).toBe(true);
      expect(authRepo.markRecoveryCodeUsed).toHaveBeenCalledWith('rc-1');
      expect(usersRepo.updatePasswordAndRevokeSessions).toHaveBeenCalledWith(
        'u-1',
        expect.stringMatching(/^\$2[aby]\$(1[2-9]|[2-9]\d)\$/),
      );
    });

    it('rejects invalid recovery code', async () => {
      const codeHash = await bcrypt.hash('ABCD-1234', 10);
      usersRepo.getUserByUsernameWithSecret.mockResolvedValueOnce({
        id: 'u-1',
        username: 'rahim_99',
        role: 'buyer',
        token_version: 1,
        is_banned: false,
      } as any);
      authRepo.getUnusedRecoveryCodes.mockResolvedValueOnce([
        { id: 'rc-1', user_id: 'u-1', code_hash: codeHash, used_at: null },
      ] as any);

      await expect(
        service.recover(
          {
            username: 'rahim_99',
            recovery_code: 'ZZZZ-9999',
            new_password: 'BrandNewPassword!42',
          },
          '10.0.0.3',
        ),
      ).rejects.toThrow(UnauthorizedException);
      expect(authRepo.markRecoveryCodeUsed).not.toHaveBeenCalled();
    });
  });
});
