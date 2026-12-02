import { Controller, Get, Post, Param, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';
import { NeonService } from './neon.service';

@Controller('neon')
export class NeonController {
  constructor(private readonly neonService: NeonService) {}

  @Get('status')
  async getStatus() {
    return this.neonService.getFullStatus();
  }

  @Get('ai/models')
  async getAiModels() {
    return this.neonService.listAiModels();
  }

  @UseGuards(JwtAuthGuard)
  @Post('realtime/conversations/:id/seal')
  async sealConversationMessages(@Param('id') id: string, @Req() req: any) {
    return this.neonService.sealConversationMessagesQuery(id, req.user.id, req.user.role);
  }
}
