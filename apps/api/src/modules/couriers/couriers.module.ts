import { Module } from '@nestjs/common';
import { CouriersController } from './couriers.controller';
import { CouriersService } from './couriers.service';
import { PathaoCourierProvider } from './providers/pathao.provider';
import { SteadfastCourierProvider } from './providers/steadfast.provider';
import { RedxCourierProvider } from './providers/redx.provider';
import { MockCourierProvider } from './providers/mock.provider';

@Module({
  controllers: [CouriersController],
  providers: [
    CouriersService,
    PathaoCourierProvider,
    SteadfastCourierProvider,
    RedxCourierProvider,
    MockCourierProvider,
  ],
  exports: [CouriersService],
})
export class CouriersModule {}

