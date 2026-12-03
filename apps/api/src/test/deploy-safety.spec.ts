import * as fs from 'fs';
import * as path from 'path';
import { validateEnvironment } from '../common/env.validation';
import { HealthController } from '../modules/health/health.controller';

describe('Deployment Safety & Health Endpoints', () => {
  const repoRoot = path.resolve(__dirname, '../../../..');
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  it('Dockerfile uses prisma migrate deploy only (no db push, no seed)', () => {
    const dockerfile = fs.readFileSync(path.join(repoRoot, 'apps/api/Dockerfile'), 'utf8');
    expect(dockerfile).not.toContain('prisma db push');
    expect(dockerfile).not.toContain('prisma:seed');
    expect(dockerfile).toContain('prisma migrate deploy');
  });

  it('render.yaml uses prisma:migrate:deploy and /health with no email env vars', () => {
    const renderYaml = fs.readFileSync(path.join(repoRoot, 'render.yaml'), 'utf8');
    expect(renderYaml).not.toContain('prisma db push');
    expect(renderYaml).not.toContain('prisma:seed');
    expect(renderYaml).not.toMatch(/EMAIL_PROVIDER|BREVO_|RESEND_|SMTP_/i);
    expect(renderYaml).toContain('prisma:migrate:deploy');
    expect(renderYaml).toContain('healthCheckPath: /health');
  });

  it('seed.ts refuses to run when NODE_ENV=production', () => {
    const seedSrc = fs.readFileSync(
      path.join(repoRoot, 'apps/api/prisma/seed/seed.ts'),
      'utf8',
    );
    expect(seedSrc).toContain("process.env.NODE_ENV === 'production'");
    expect(seedSrc).toContain('process.exit(1)');
  });

  it('validateEnvironment checks required production secrets without email dependencies', () => {
    process.env.NODE_ENV = 'production';
    process.env.DATABASE_URL = 'postgresql://user:pass@host/db';
    process.env.JWT_ACCESS_SECRET = 'a'.repeat(40);
    process.env.JWT_REFRESH_SECRET = 'b'.repeat(40);
    process.env.STORAGE_PROVIDER = 'local';

    expect(validateEnvironment()).toEqual([]);
  });

  it('HealthController reports DB status on /health and /health/ready', async () => {
    const mockPrisma: any = {
      isConnected: true,
      $queryRawUnsafe: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    };

    const controller = new HealthController(mockPrisma);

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

    mockPrisma.$queryRawUnsafe.mockRejectedValueOnce(new Error('DB down'));
    await controller.getReadiness(mockRes);
    expect(mockRes.status).toHaveBeenCalledWith(503);
    expect(payload.status).toBe('not_ready');
  });
});
