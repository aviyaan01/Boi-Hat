import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { CategoriesRepository } from '../modules/categories/categories.repository';
import { BooksRepository } from '../modules/books/books.repository';
import { WishlistRepository } from '../modules/wishlist/wishlist.repository';
import { ReviewsRepository } from '../modules/reviews/reviews.repository';
import { OrdersRepository } from '../modules/orders/orders.repository';
import { PaymentsRepository } from '../modules/payments/payments.repository';
import { WalletRepository } from '../modules/wallet/wallet.repository';
import { UsersRepository } from '../modules/users/users.repository';
import { AuthRepository } from '../modules/auth/auth.repository';
import { MessagesRepository } from '../modules/messages/messages.repository';
import { MerchantsRepository } from '../modules/merchants/merchants.repository';
import { AdsRepository } from '../modules/ads/ads.repository';
import { CouriersRepository } from '../modules/couriers/couriers.repository';
import { RecommendationsRepository } from '../modules/recommendations/recommendations.repository';

@Global()
@Module({
  providers: [
    PrismaService,
    UsersRepository,
    AuthRepository,
    CategoriesRepository,
    BooksRepository,
    WishlistRepository,
    ReviewsRepository,
    OrdersRepository,
    PaymentsRepository,
    WalletRepository,
    MessagesRepository,
    MerchantsRepository,
    AdsRepository,
    CouriersRepository,
    RecommendationsRepository,
  ],
  exports: [
    PrismaService,
    UsersRepository,
    AuthRepository,
    CategoriesRepository,
    BooksRepository,
    WishlistRepository,
    ReviewsRepository,
    OrdersRepository,
    PaymentsRepository,
    WalletRepository,
    MessagesRepository,
    MerchantsRepository,
    AdsRepository,
    CouriersRepository,
    RecommendationsRepository,
  ],
})
export class CommonModule {}
