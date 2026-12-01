import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Body,
  UseGuards,
  Req,
} from '@nestjs/common';
import { WishlistRepository } from './wishlist.repository';
import { RecommendationsRepository } from '../recommendations/recommendations.repository';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';

@Controller()
@UseGuards(JwtAuthGuard)
export class WishlistController {
  constructor(
    private readonly wishlistRepo: WishlistRepository,
    private readonly recRepo: RecommendationsRepository,
  ) {}

  @Get('wishlist')
  async getMyWishlist(@Req() req: any) {
    return this.wishlistRepo.getWishlist(req.user.id);
  }

  @Get('wishlist/check/:bookId')
  async checkWishlist(@Req() req: any, @Param('bookId') bookId: string) {
    const isWishlisted = await this.wishlistRepo.isBookWishlisted(req.user.id, bookId);
    return { isWishlisted };
  }

  @Post('wishlist/:bookId')
  async addToWishlist(@Req() req: any, @Param('bookId') bookId: string) {
    return this.wishlistRepo.addToWishlist(req.user.id, bookId);
  }

  @Delete('wishlist/:bookId')
  async removeFromWishlist(@Req() req: any, @Param('bookId') bookId: string) {
    return this.wishlistRepo.removeFromWishlist(req.user.id, bookId);
  }

  // Saved Searches (Section 7 & 9)
  @Get('saved-searches')
  async getSavedSearches(@Req() req: any) {
    return this.recRepo.getSavedSearches(req.user.id);
  }

  @Post('saved-searches')
  async saveSearch(
    @Req() req: any,
    @Body() body: { query_json: any; notify_enabled?: boolean },
  ) {
    return this.recRepo.saveSearch(req.user.id, body.query_json, body.notify_enabled ?? true);
  }

  @Delete('saved-searches/:id')
  async deleteSavedSearch(@Req() req: any, @Param('id') id: string) {
    return this.recRepo.deleteSavedSearch(req.user.id, id);
  }
}
