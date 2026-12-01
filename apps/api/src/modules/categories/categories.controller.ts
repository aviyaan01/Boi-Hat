import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  UseGuards,
} from '@nestjs/common';
import { CategoriesRepository } from './categories.repository';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';
import { RolesGuard } from '../../common/roles.guard';
import { Roles } from '../../common/roles.decorator';
import { Role } from '@boi-hat/shared-types';

@Controller()
export class CategoriesController {
  constructor(private readonly categoriesRepo: CategoriesRepository) {}

  @Get('categories/tree')
  async getCategoryTree() {
    return this.categoriesRepo.getCategoriesTree();
  }

  @Post('admin/categories')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  async createCategory(
    @Body()
    body: {
      name_en: string;
      name_bn: string;
      parent_id?: string;
      icon_url?: string;
      slug?: string;
    },
  ) {
    return this.categoriesRepo.createCategory(body);
  }

  @Patch('admin/categories/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  async updateCategory(@Param('id') id: string, @Body() body: any) {
    return this.categoriesRepo.updateCategory(id, body);
  }

  @Delete('admin/categories/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  async deleteCategory(@Param('id') id: string) {
    return this.categoriesRepo.deleteCategory(id);
  }
}
