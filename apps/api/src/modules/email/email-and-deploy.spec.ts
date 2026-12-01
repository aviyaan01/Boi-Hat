import * as fs from 'fs';
import * as path from 'path';
import { ConfigService } from '@nestjs/config';
import { EmailService } from './email.service';
import { BrevoEmailProvider } from './brevo-email.provider';
import { validateEnvironment } from '../../common/env.validation';
import { HealthController } from '../health/health.controller';

describe('Deployment Safety, Baseline Migrations & Email Provider Hardening', () => {
  const repoRoot = path.resolve(__dirname, '../../../../..');
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  describe('1. Dockerfile, render.yaml, package.json, baseline migration & dev-only seed', () => {
    it('Dockerfile uses prisma migrate deploy only (no db push, no seed)', () => {
      const dockerfile = fs.readFileSync(path.join(repoRoot, 'apps/api/Dockerfile'), 'utf8');
      expect(dockerfile).not.toContain('prisma db push');
      expect(dockerfile).not.toContain('prisma:seed');
      expect(dockerfile).toContain('prisma migrate deploy');
    });

    it('render.yaml uses prisma:migrate:deploy, /health, and a real EMAIL_PROVIDER (not console)', () => {
      const renderYaml = fs.readFileSync(path.join(repoRoot, 'render.yaml'), 'utf8');
      expect(renderYaml).not.toContain('prisma db push');
      expect(renderYaml).not.toContain('prisma:seed');
      expect(renderYaml).not.toMatch(/key:\s*EMAIL_PROVIDER\s*\r?\n\s*value:\s*console/i);
      expect(renderYaml).toContain('prisma:migrate:deploy');
      expect(renderYaml).toContain('healthCheckPath: /health');
    });

    it('package.json scripts do not use prisma db push', () => {
      const apiPkg = JSON.parse(
        fs.readFileSync(path.join(repoRoot, 'apps/api/package.json'), 'utf8'),
      );
      const rootPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));

      expect(apiPkg.scripts['prisma:migrate']).not.toContain('db push');
      expect(apiPkg.scripts['prisma:migrate:deploy']).toBe('prisma migrate deploy');
      expect(rootPkg.scripts['migrate']).toContain('prisma:migrate:deploy');
    });

    it('baseline migration and migration_lock.toml exist and include latest models', () => {
      const lockPath = path.join(repoRoot, 'apps/api/prisma/migrations/migration_lock.toml');
      const sqlPath = path.join(
        repoRoot,
        'apps/api/prisma/migrations/20261101000000_init/migration.sql',
      );
      expect(fs.existsSync(lockPath)).toBe(true);
      expect(fs.readFileSync(lockPath, 'utf8')).toContain('provider = "postgresql"');

      const sql = fs.readFileSync(sqlPath, 'utf8');
      expect(sql).toContain('CREATE TABLE "wallet_transactions"');
      expect(sql).toContain('CREATE TABLE "courier_parcels"');
    });

    it('seed.ts refuses to run when NODE_ENV=production', () => {
      const seedSrc = fs.readFileSync(
        path.join(repoRoot, 'apps/api/prisma/seed/seed.ts'),
        'utf8',
      );
      expect(seedSrc).toContain("process.env.NODE_ENV === 'production'");
      expect(seedSrc).toContain('process.exit(1)');
    });
  });

  describe('2. EmailService real providers (Resend/SMTP/Brevo) & production fail-fast', () => {
    it('fails startup in production when EMAIL_PROVIDER=console or unset', () => {
      process.env.NODE_ENV = 'production';
      delete process.env.EMAIL_PROVIDER;

      const unsetConfig = new ConfigService({ NODE_ENV: 'production' });
      const svcUnset = new EmailService(unsetConfig, new BrevoEmailProvider(unsetConfig));
      expect(() => svcUnset.onModuleInit()).toThrow(/not allowed in production/i);

      const consoleConfig = new ConfigService({
        NODE_ENV: 'production',
        EMAIL_PROVIDER: 'console',
      });
      const svcConsole = new EmailService(consoleConfig, new BrevoEmailProvider(consoleConfig));
      expect(() => svcConsole.onModuleInit()).toThrow(/not allowed in production/i);
    });

    it('fails startup in production when EMAIL_PROVIDER=resend without RESEND_API_KEY', () => {
      process.env.NODE_ENV = 'production';
      delete process.env.RESEND_API_KEY;

      const cfg = new ConfigService({ NODE_ENV: 'production', EMAIL_PROVIDER: 'resend' });
      const svc = new EmailService(cfg, new BrevoEmailProvider(cfg));
      expect(() => svc.onModuleInit()).toThrow(/RESEND_API_KEY is required/i);
    });

    it('fails startup in production when EMAIL_PROVIDER=smtp without SMTP credentials', () => {
      process.env.NODE_ENV = 'production';
      delete process.env.SMTP_HOST;
      delete process.env.SMTP_USER;
      delete process.env.SMTP_PASS;

      const cfg = new ConfigService({ NODE_ENV: 'production', EMAIL_PROVIDER: 'smtp' });
      const svc = new EmailService(cfg, new BrevoEmailProvider(cfg));
      expect(() => svc.onModuleInit()).toThrow(/SMTP_HOST, SMTP_USER, and SMTP_PASS are required/i);
    });

    it('sends verification email via Resend HTTPS API when configured', async () => {
      process.env.NODE_ENV = 'production';
      const cfg = new ConfigService({
        NODE_ENV: 'production',
        EMAIL_PROVIDER: 'resend',
        RESEND_API_KEY: 're_test_123456789',
        EMAIL_FROM: 'Boi-Hat <noreply@boihat.com>',
      });
      const svc = new EmailService(cfg, new BrevoEmailProvider(cfg));
      svc.onModuleInit();

      expect(svc.getHealthStatus()).toEqual({ provider: 'resend', configured: true });

      const fetchSpy = jest
        .spyOn(global as any, 'fetch')
        .mockResolvedValue({ ok: true, status: 200, text: async () => '{"id":"msg_1"}' } as any);

      const ok = await svc.sendVerificationCode('reader@example.com', '654321', 'login');
      expect(ok).toBe(true);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://api.resend.com/emails',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            Authorization: 'Bearer re_test_123456789',
          }),
        }),
      );
    });

    it('validateEnvironment reports errors in production when EMAIL_PROVIDER=console or RESEND_API_KEY missing', () => {
      process.env.NODE_ENV = 'production';
      process.env.DATABASE_URL = 'postgresql://user:pass@host/db';
      process.env.JWT_ACCESS_SECRET = 'a'.repeat(40);
      process.env.JWT_REFRESH_SECRET = 'b'.repeat(40);
      process.env.STORAGE_PROVIDER = 'local';

      process.env.EMAIL_PROVIDER = 'console';
      expect(validateEnvironment().some((e) => /console mode is forbidden/i.test(e))).toBe(true);

      process.env.EMAIL_PROVIDER = 'resend';
      delete process.env.RESEND_API_KEY;
      expect(validateEnvironment().some((e) => /RESEND_API_KEY is required/i.test(e))).toBe(true);

      process.env.RESEND_API_KEY = 're_live_valid_key';
      expect(validateEnvironment()).toEqual([]);
    });

    it('HealthController reports DB and email readiness on /health and /health/ready', async () => {
      const mockPrisma: any = {
        isConnected: true,
        $queryRawUnsafe: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
      };
      const cfg = new ConfigService({
        NODE_ENV: 'production',
        EMAIL_PROVIDER: 'resend',
        RESEND_API_KEY: 're_test_key',
      });
      const emailSvc = new EmailService(cfg, new BrevoEmailProvider(cfg));
      emailSvc.onModuleInit();

      const controller = new HealthController(mockPrisma, emailSvc);

      let payload: any;
      const mockRes: any = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn().mockImplementation((d) => {
          payload = d;
          return d;
        }),
      };

      await controller.getReadiness(mockRes);
      expect(mockRes.status).toHaveBeenCalledWith(200);
      expect(payload.status).toBe('ready');
      expect(payload.db).toBe('ok');
      expect(payload.email).toEqual({ provider: 'resend', configured: true });

      // Simulate DB down -> 503
      mockPrisma.$queryRawUnsafe.mockRejectedValueOnce(new Error('DB down'));
      await controller.getReadiness(mockRes);
      expect(mockRes.status).toHaveBeenCalledWith(503);
      expect(payload.status).toBe('not_ready');
    });
  });
});
