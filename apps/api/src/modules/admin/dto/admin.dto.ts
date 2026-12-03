import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class ResolveDisputeDto {
  @IsIn(['refund_buyer', 'release_to_seller'])
  resolution: 'refund_buyer' | 'release_to_seller';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  resolution_notes?: string;
}

export class AdminResetPasswordDto {
  @IsNotEmpty()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  new_password: string;
}
