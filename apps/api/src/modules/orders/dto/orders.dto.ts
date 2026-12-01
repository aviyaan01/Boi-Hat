import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { CourierProvider, OrderStatus, PaymentMethod } from '@boi-hat/shared-types';

export class CreateOrderDto {
  @IsNotEmpty()
  @IsString()
  book_id: string;

  @IsNotEmpty()
  @IsString()
  @MaxLength(300)
  delivery_address: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  delivery_city?: string;

  @IsOptional()
  @IsEnum(PaymentMethod)
  payment_method?: PaymentMethod;

  @IsOptional()
  @IsEnum(CourierProvider)
  courier_provider?: CourierProvider;
}

export class UpdateOrderStatusDto {
  @IsEnum(OrderStatus)
  status: OrderStatus;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  courier_tracking_id?: string;
}

export class RaiseDisputeDto {
  @IsNotEmpty()
  @IsString()
  @MaxLength(1000)
  reason: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  evidence?: string[];
}
