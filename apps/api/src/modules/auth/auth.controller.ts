import {
  Controller,
  Get,
  Post,
  Body,
  Query,
  Res,
  Req,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import {
  SignupRequestCodeDto,
  SignupVerifyCodeDto,
  LoginRequestCodeDto,
  LoginVerifyCodeDto,
  RefreshTokenDto,
} from './dto/auth.dto';
import { Response, Request } from 'express';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  private extractClientIp(req: Request): string {
    // Rely on Express req.ip, which respects the app's configured `trust proxy` setting
    // and never blindly trusts a spoofable X-Forwarded-For header.
    return req.ip || req.socket?.remoteAddress || '127.0.0.1';
  }

  // ==========================================================================
  // Username Availability
  // ==========================================================================
  @Get('username-available')
  @HttpCode(HttpStatus.OK)
  async checkUsernameAvailable(@Query('u') u: string, @Req() req: Request) {
    const ip = this.extractClientIp(req);
    return this.authService.checkUsernameAvailable(u, ip);
  }

  // ==========================================================================
  // Signup with Email Verification
  // ==========================================================================
  @Post('signup/request-code')
  @HttpCode(HttpStatus.OK)
  async requestSignupCode(
    @Body() dto: SignupRequestCodeDto,
    @Req() req: Request,
  ) {
    const ip = this.extractClientIp(req);
    return this.authService.requestSignupCode(dto, ip);
  }

  @Post('signup/verify-code')
  @HttpCode(HttpStatus.OK)
  async verifySignupCode(
    @Body() dto: SignupVerifyCodeDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.verifySignupCode(dto);

    res.cookie('refreshToken', result.refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 30 * 24 * 60 * 60 * 1000,
      path: '/auth/refresh',
    });

    return {
      user: result.user,
      isNewUser: result.isNewUser,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
    };
  }

  // ==========================================================================
  // Login with Email / Username Verification
  // ==========================================================================
  @Post('login/request-code')
  @HttpCode(HttpStatus.OK)
  async requestLoginCode(
    @Body() dto: LoginRequestCodeDto,
    @Req() req: Request,
  ) {
    const ip = this.extractClientIp(req);
    return this.authService.requestLoginCode(dto, ip);
  }

  @Post('login/verify-code')
  @HttpCode(HttpStatus.OK)
  async verifyLoginCode(
    @Body() dto: LoginVerifyCodeDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.verifyLoginCode(dto);

    res.cookie('refreshToken', result.refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 30 * 24 * 60 * 60 * 1000,
      path: '/auth/refresh',
    });

    return {
      user: result.user,
      isNewUser: result.isNewUser,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
    };
  }

  // ==========================================================================
  // Token Refresh & Logout
  // ==========================================================================
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Req() req: Request,
    @Body() dto: RefreshTokenDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const token = req.cookies?.refreshToken || dto?.refreshToken;
    const tokens = await this.authService.refreshToken(token);

    res.cookie('refreshToken', tokens.refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 30 * 24 * 60 * 60 * 1000,
      path: '/auth/refresh',
    });

    return tokens;
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async logout(@Req() req: any, @Res({ passthrough: true }) res: Response) {
    await this.authService.logout(req.user.id);
    res.clearCookie('refreshToken', { path: '/auth/refresh' });
    return { message: 'Logged out successfully' };
  }
}
