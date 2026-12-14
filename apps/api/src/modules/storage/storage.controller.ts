import {
  Controller,
  Post,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
  BadRequestException,
  PayloadTooLargeException,
  Query,
  UseGuards,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { StorageService } from './storage.service';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5MB
const MAX_FILES_COUNT = 8;

const FOLDER_ALIASES: Record<string, string> = {
  'boihat/books': 'boihat/books',
  books: 'boihat/books',
  'boihat/avatars': 'boihat/avatars',
  avatars: 'boihat/avatars',
  'boihat/shops': 'boihat/shops',
  shops: 'boihat/shops',
};

export function resolveUploadFolder(folder?: string): string {
  const clean = (folder || 'boihat/books').trim();
  const mapped = FOLDER_ALIASES[clean];
  if (!mapped) {
    throw new BadRequestException(
      'অবৈধ ফোল্ডার নাম। অনুমোদিত ফোল্ডার: books, avatars, shops (Invalid upload folder. Allowed: boihat/books, boihat/avatars, boihat/shops)',
    );
  }
  return mapped;
}

function validateImageFile(file: Express.Multer.File): void {
  if (!file) {
    throw new BadRequestException('কোনো ছবি পাওয়া যায়নি (No image file uploaded)');
  }
  if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
    throw new BadRequestException(
      'শুধুমাত্র JPG, PNG এবং WebP ছবি আপলোড করা যাবে (Only JPG, PNG, and WebP images are allowed)',
    );
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    throw new PayloadTooLargeException(
      'ছবির সাইজ সর্বোচ্চ ৫ মেগাবাইট হতে পারে (Image size must not exceed 5MB)',
    );
  }
}

@Controller('uploads')
@UseGuards(JwtAuthGuard)
export class StorageController {
  constructor(private readonly storageService: StorageService) {}

  @Post('image')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_FILE_SIZE_BYTES },
    }),
  )
  async uploadSingle(
    @UploadedFile() file: Express.Multer.File,
    @Query('folder') folder = 'boihat/books',
  ) {
    validateImageFile(file);
    const safeFolder = resolveUploadFolder(folder);
    return this.storageService.uploadImage(file, safeFolder);
  }

  @Post('images')
  @UseInterceptors(
    FilesInterceptor('files', MAX_FILES_COUNT, {
      limits: { fileSize: MAX_FILE_SIZE_BYTES },
    }),
  )
  async uploadMultiple(
    @UploadedFiles() files: Express.Multer.File[],
    @Query('folder') folder = 'boihat/books',
  ) {
    if (!files || files.length === 0) {
      throw new BadRequestException('কোনো ছবি পাওয়া যায়নি (No files uploaded)');
    }
    if (files.length > MAX_FILES_COUNT) {
      throw new BadRequestException(
        `সর্বোচ্চ ${MAX_FILES_COUNT}টি ছবি আপলোড করা যাবে (Maximum ${MAX_FILES_COUNT} images allowed)`,
      );
    }

    for (const file of files) {
      validateImageFile(file);
    }

    const safeFolder = resolveUploadFolder(folder);
    const results = await Promise.all(
      files.map((file) => this.storageService.uploadImage(file, safeFolder)),
    );

    return {
      count: results.length,
      images: results,
    };
  }
}
