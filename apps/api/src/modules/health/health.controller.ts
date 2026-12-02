import { Controller, Get, Res, HttpStatus, Optional } from '@nestjs/common';
import { Response } from 'express';
import { PrismaService } from '../../common/prisma.service';
import { EmailService } from '../email/email.service';

@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly emailService?: EmailService,
  ) {}

  private async checkDb(): Promise<'ok' | 'down'> {
    if (!this.prisma.isConnected) {
      return 'down';
    }
    try {
      await Promise.race([
        this.prisma.$queryRawUnsafe('SELECT 1'),
        new Promise((_, reject) => setTimeout(() => reject(new Error('DB ping timeout')), 2000)),
      ]);
      return 'ok';
    } catch {
      return 'down';
    }
  }

  @Get()
  async getHealth(@Res() res: Response) {
    const dbStatus = await this.checkDb();
    const email = this.emailService
      ? this.emailService.getHealthStatus()
      : { provider: 'unknown', configured: false };
    const emailQuota = this.emailService ? this.emailService.getDailyQuotaStatus() : undefined;

    return res.status(HttpStatus.OK).json({
      status: 'ok',
      service: 'boi-hat-api',
      timestamp: new Date().toISOString(),
      db: dbStatus,
      email,
      ...(emailQuota ? { emailQuota } : {}),
    });
  }

  @Get('ready')
  async getReadiness(@Res() res: Response) {
    const dbStatus = await this.checkDb();
    const email = this.emailService
      ? this.emailService.getHealthStatus()
      : { provider: 'unknown', configured: false };
    const ready = dbStatus === 'ok' && email.configured;

    return res.status(ready ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE).json({
      status: ready ? 'ready' : 'not_ready',
      service: 'boi-hat-api',
      timestamp: new Date().toISOString(),
      db: dbStatus,
      email,
    });
  }
}
