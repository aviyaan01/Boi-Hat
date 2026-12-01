import {
  Controller,
  Get,
  Post,
  Body,
  UseGuards,
  Req,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';
import { RolesGuard } from '../../common/roles.guard';
import { Roles } from '../../common/roles.decorator';
import { Role } from '@boi-hat/shared-types';
import { WalletRepository } from './wallet.repository';
import { RequestPayoutDto } from './dto/payout.dto';

@Controller('wallet')
@UseGuards(JwtAuthGuard)
export class WalletController {
  constructor(private readonly walletRepo: WalletRepository) {}

  @Get()
  async getWallet(@Req() req: any) {
    return this.walletRepo.getWalletSummary(req.user.id);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @Post('release-pending')
  async releasePendingFunds() {
    return this.walletRepo.releaseExpiredDisputes();
  }

  @Post('payout-request')
  async requestPayout(@Req() req: any, @Body() body: RequestPayoutDto) {
    return this.walletRepo.requestPayout(req.user.id, body);
  }
}
