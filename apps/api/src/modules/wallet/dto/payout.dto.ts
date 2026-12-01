import {
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { PayoutMethod } from '@boi-hat/shared-types';

export class RequestPayoutDto {
  @IsNumber()
  @IsPositive()
  @Min(100, { message: 'সর্বনিম্ন উত্তোলন পরিমাণ ১০০ টাকা' })
  amount: number;

  @IsEnum(PayoutMethod)
  method: PayoutMethod;

  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  account_number: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  bank_name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  branch_name?: string;
}
