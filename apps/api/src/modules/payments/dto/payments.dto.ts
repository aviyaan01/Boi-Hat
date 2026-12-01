import { IsEnum, IsIn, IsNumber, IsOptional, IsString } from 'class-validator';
import { FeaturedPackage } from '@boi-hat/shared-types';

export class InitPaymentDto {
  @IsOptional()
  @IsString()
  order_id?: string;

  @IsOptional()
  @IsString()
  book_id?: string;

  @IsOptional()
  @IsEnum(FeaturedPackage)
  ad_package?: FeaturedPackage;

  // Accepted optionally for backwards-compatible clients, but ALWAYS ignored server-side
  @IsOptional()
  @IsNumber()
  amount?: number;

  // Accepted optionally for backwards-compatible clients, but ALWAYS ignored server-side
  @IsOptional()
  @IsString()
  redirect_url?: string;
}

export class MockCompleteDto {
  @IsString()
  transaction_id: string;

  @IsIn(['paid', 'failed', 'cancelled'])
  status: 'paid' | 'failed' | 'cancelled';
}
