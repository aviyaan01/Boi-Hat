import { Module } from '@nestjs/common';
import { NeonService } from './neon.service';
import { NeonController } from './neon.controller';
import { StorageModule } from '../storage/storage.module';

@Module({
  imports: [StorageModule],
  controllers: [NeonController],
  providers: [NeonService],
  exports: [NeonService],
})
export class NeonModule {}
