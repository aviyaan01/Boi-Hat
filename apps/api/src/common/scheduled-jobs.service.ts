import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { WalletRepository } from '../modules/wallet/wallet.repository';
import { AdsRepository } from '../modules/ads/ads.repository';

@Injectable()
export class ScheduledJobsService {
  private readonly logger = new Logger(ScheduledJobsService.name);

  constructor(
    private readonly walletRepo: WalletRepository,
    private readonly adsRepo: AdsRepository,
  ) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  async handleReleaseExpiredEscrow() {
    try {
      const result = await this.walletRepo.releaseExpiredDisputes();
      if (result.releasedCount > 0) {
        this.logger.log(
          `[Cron] Released pending escrow for ${result.releasedCount} order(s) totaling ৳${result.releasedAmount}.`,
        );
      }
      return result;
    } catch (err: any) {
      this.logger.error(`[Cron] Failed to release expired escrow: ${err?.message || err}`);
      return { releasedCount: 0, releasedAmount: 0 };
    }
  }

  @Cron(CronExpression.EVERY_10_MINUTES)
  async handleExpireFeaturedAds() {
    try {
      const result = await this.adsRepo.checkExpiredAds();
      if (result.expiredCount > 0) {
        this.logger.log(`[Cron] Expired ${result.expiredCount} featured ad(s).`);
      }
      return result;
    } catch (err: any) {
      this.logger.error(`[Cron] Failed to expire featured ads: ${err?.message || err}`);
      return { expiredCount: 0 };
    }
  }
}
