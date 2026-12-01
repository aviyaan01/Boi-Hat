import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';

@Injectable()
export class CategoriesRepository {
  constructor(private readonly prisma: PrismaService) {}

  async getCategoriesTree() {
    const all = await this.prisma.category.findMany({
      orderBy: [{ sort_order: 'asc' }, { name_en: 'asc' }],
    });

    const nodeMap = new Map<string, any>();
    for (const c of all) {
      nodeMap.set(c.id, {
        ...c,
        children: [],
      });
    }

    const roots: any[] = [];
    for (const c of all) {
      const node = nodeMap.get(c.id);
      if (c.parent_id && nodeMap.has(c.parent_id)) {
        nodeMap.get(c.parent_id).children.push(node);
      } else {
        roots.push(node);
      }
    }
    return roots;
  }

  async createCategory(data: {
    name_en: string;
    name_bn: string;
    parent_id?: string;
    icon_url?: string;
    slug?: string;
    sort_order?: number;
  }) {
    let level = 1;
    if (data.parent_id) {
      const parent = await this.prisma.category.findUnique({
        where: { id: data.parent_id },
      });
      if (parent) {
        level = parent.level + 1;
      }
    }

    const slug =
      data.slug ||
      data.name_en
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') ||
      `cat-${Date.now()}`;

    return this.prisma.category.create({
      data: {
        parent_id: data.parent_id || null,
        name_en: data.name_en,
        name_bn: data.name_bn,
        level,
        icon_url: data.icon_url || null,
        sort_order: data.sort_order ?? 0,
        slug,
      },
    });
  }

  async updateCategory(
    id: string,
    data: Partial<{
      name_en: string;
      name_bn: string;
      parent_id: string | null;
      icon_url: string | null;
      sort_order: number;
      slug: string;
    }>,
  ) {
    try {
      return await this.prisma.category.update({
        where: { id },
        data,
      });
    } catch (err: any) {
      if (err?.code === 'P2025') return null;
      throw err;
    }
  }

  async deleteCategory(id: string) {
    try {
      await this.prisma.category.delete({ where: { id } });
      return { deleted: true };
    } catch (err: any) {
      if (err?.code === 'P2025') return { deleted: false };
      throw err;
    }
  }

  async findOrCreateCategory(name: string) {
    const clean = (name || 'সাধারণ').trim();
    const existing = await this.prisma.category.findFirst({
      where: {
        OR: [
          { name_bn: { equals: clean, mode: 'insensitive' } },
          { name_en: { equals: clean, mode: 'insensitive' } },
          { slug: { equals: clean.toLowerCase() } },
        ],
      },
    });
    if (existing) return existing;

    const slug =
      clean
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || `cat-${Date.now()}`;

    return this.prisma.category.create({
      data: {
        name_en: clean,
        name_bn: clean,
        level: 1,
        sort_order: 99,
        slug: `${slug}-${Math.floor(100 + Math.random() * 900)}`,
      },
    });
  }
}
