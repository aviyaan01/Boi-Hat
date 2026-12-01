import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { MerchantsService } from './merchants.service';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';
import { RolesGuard } from '../../common/roles.guard';
import { Roles } from '../../common/roles.decorator';
import { Role } from '@boi-hat/shared-types';

@Controller('merchants')
export class MerchantsController {
  constructor(private readonly merchantsService: MerchantsService) {}

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER, Role.MERCHANT, Role.ADMIN)
  @Get('template')
  downloadCsvTemplate(@Res() res: Response) {
    const csv = this.merchantsService.generateCsvTemplate();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="boi_hat_inventory_template.csv"',
    );
    return res.send(csv);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER, Role.MERCHANT, Role.ADMIN)
  @Post('inventory/csv-preview')
  previewCsv(@Body() body: { csv: string }) {
    return this.merchantsService.parseAndValidateCsv(body.csv);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER, Role.MERCHANT, Role.ADMIN)
  @Post('inventory/bulk-import')
  async bulkImport(@Req() req: any, @Body() body: { items: any[] }) {
    return this.merchantsService.bulkImport(req.user.id, body.items);
  }

  // Public storefront browsing endpoints
  @Get('shops')
  getAllShops() {
    return this.merchantsService.getAllShops();
  }

  @Get('shops/:id')
  getShopDetails(@Param('id') id: string) {
    return this.merchantsService.getShopDetails(id);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER, Role.MERCHANT, Role.ADMIN)
  @Get('my-store')
  getMyStore(@Req() req: any) {
    return this.merchantsService.getMyStore(req.user.id);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SELLER, Role.MERCHANT, Role.ADMIN)
  @Patch('my-store')
  updateMyStore(@Req() req: any, @Body() body: any) {
    return this.merchantsService.updateMyStore(req.user.id, body);
  }
}
