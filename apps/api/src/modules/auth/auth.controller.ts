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
  SignupDto,
  LoginDto,
  RecoverAccountDto,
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

  private setRefreshCookie(res: Response, refreshToken: string) {
    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 30 * 24 * 60 * 60 * 1000,
      path: '/auth/refresh',
    });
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
  // Signup (username + password + one-time recovery codes)
  // ==========================================================================
  @Post('signup')
  @HttpCode(HttpStatus.CREATED)
  async signup(
    @Body() dto: SignupDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ip = this.extractClientIp(req);
    const result = await this.authService.signup(dto, ip);
    this.setRefreshCookie(res, result.refreshToken);
    return result;
  }

  // ==========================================================================
  // Login (username + password)
  // ==========================================================================
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ip = this.extractClientIp(req);
    const result = await this.authService.login(dto, ip);
    this.setRefreshCookie(res, result.refreshToken);
    return result;
  }

  // ==========================================================================
  // Account Recovery (username + recovery_code + new_password)
  // ==========================================================================
  @Post('recover')
  @HttpCode(HttpStatus.OK)
  async recover(@Body() dto: RecoverAccountDto, @Req() req: Request) {
    const ip = this.extractClientIp(req);
    return this.authService.recover(dto, ip);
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
    this.setRefreshCookie(res, tokens.refreshToken);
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
