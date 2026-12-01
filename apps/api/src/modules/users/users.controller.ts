import {
  Controller,
  Get,
  Patch,
  Body,
  Param,
  UseGuards,
  Req,
  NotFoundException,
} from '@nestjs/common';
import { UsersRepository } from './users.repository';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';
import { UpdateMeDto } from './dto/update-me.dto';

@Controller('users')
export class UsersController {
  constructor(private readonly usersRepo: UsersRepository) {}

  @Get('me')
  @UseGuards(JwtAuthGuard)
  async getMe(@Req() req: any) {
    return this.usersRepo.getUserById(req.user.id);
  }

  @Patch('me')
  @UseGuards(JwtAuthGuard)
  async updateMe(@Req() req: any, @Body() dto: UpdateMeDto) {
    const allowedUpdate: Record<string, any> = {};
    if (dto.name !== undefined) allowedUpdate.name = dto.name;
    if (dto.avatar_url !== undefined) allowedUpdate.avatar_url = dto.avatar_url;
    else if (dto.avatar !== undefined) allowedUpdate.avatar_url = dto.avatar;
    if (dto.phone !== undefined) allowedUpdate.phone = dto.phone;
    if (dto.city !== undefined) allowedUpdate.city = dto.city;
    if (dto.area !== undefined) allowedUpdate.area = dto.area;

    const updated = await this.usersRepo.updateUser(req.user.id, allowedUpdate);
    return updated;
  }

  @Get(':id/public')
  async getPublicProfile(@Param('id') id: string) {
    const profile = await this.usersRepo.getPublicSellerProfile(id);
    if (!profile) {
      throw new NotFoundException('Seller profile not found');
    }
    return profile;
  }
}
