import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { CommonModule } from '../../common/common.module';
import { EmailModule } from '../email/email.module';

@Module({
  imports: [CommonModule, EmailModule],
  controllers: [HealthController],
})
export class HealthModule {}
