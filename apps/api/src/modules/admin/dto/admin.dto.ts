import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class ResolveDisputeDto {
  @IsIn(['refund_buyer', 'release_to_seller'])
  resolution: 'refund_buyer' | 'release_to_seller';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  resolution_notes?: string;
}
