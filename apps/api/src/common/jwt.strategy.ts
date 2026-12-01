import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { UsersRepository } from '../modules/users/users.repository';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    private readonly usersRepo: UsersRepository,
  ) {
    const secret =
      configService.get<string>('JWT_ACCESS_SECRET') ||
      configService.get<string>('JWT_SECRET');
    if (!secret || secret.length < 32) {
      throw new Error(
        'FATAL: JWT_ACCESS_SECRET (or JWT_SECRET) must be configured and at least 32 characters long.',
      );
    }

    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: secret,
    });
  }

  async validate(payload: { sub: string; phone?: string; role: string; token_version?: number }) {
    const user = await this.usersRepo.getUserById(payload.sub);
    if (!user) {
      throw new UnauthorizedException('User account no longer exists');
    }
    if (user.is_banned) {
      throw new UnauthorizedException('Account has been suspended');
    }
    const currentVersion = user.token_version ?? 1;
    if (payload.token_version === undefined || payload.token_version !== currentVersion) {
      throw new UnauthorizedException('Token has been revoked');
    }
    return user;
  }
}
