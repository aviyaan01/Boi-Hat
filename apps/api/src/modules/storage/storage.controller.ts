import {
  Controller,
  Post,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { StorageService } from './storage.service';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';

const DEFAULT_UPLOAD_FOLDER = 'boihat/books';
const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB per image
const MAX_UPLOAD_IMAGES = 4;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function imageFileFilter(
  _req: any,
  file: Express.Multer.File,
  cb: (error: Error | null, acceptFile: boolean) => void,
) {
  if (!ALLOWED_MIME_TYPES.has((file.mimetype || '').toLowerCase())) {
    return cb(
      new BadRequestException(
        'অবৈধ ছবির ফরম্যাট। শুধুমাত্র JPG, PNG অথবা WebP ছবি আপলোড করা যাবে। (Only image/jpeg, image/png, image/webp allowed)',
      ),
      false,
    );
  }
  return cb(null, true);
}

@Controller('uploads')
@UseGuards(JwtAuthGuard)
export class StorageController {
  constructor(private readonly storageService: StorageService) {}

  @Post('image')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_FILE_SIZE_BYTES },
      fileFilter: imageFileFilter,
    }),
  )
  async uploadSingle(@UploadedFile() file: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }
    const result = await this.storageService.uploadImage(file, DEFAULT_UPLOAD_FOLDER);
    return {
      ...result,
      secure_url: result.url,
    };
  }

  @Post('images')
  @UseInterceptors(
    FilesInterceptor('files', MAX_UPLOAD_IMAGES, {
      storage: memoryStorage(),
      limits: { fileSize: MAX_FILE_SIZE_BYTES, files: MAX_UPLOAD_IMAGES },
      fileFilter: imageFileFilter,
    }),
  )
  async uploadMultiple(@UploadedFiles() files: Express.Multer.File[]) {
    if (!files || files.length === 0) {
      throw new BadRequestException('No files uploaded');
    }
    if (files.length > MAX_UPLOAD_IMAGES) {
      throw new BadRequestException(
        `সর্বোচ্চ ${MAX_UPLOAD_IMAGES}টি ছবি আপলোড করা যাবে (Maximum ${MAX_UPLOAD_IMAGES} images allowed)`,
      );
    }

    const results = await Promise.all(
      files.map(async (file) => {
        const uploaded = await this.storageService.uploadImage(file, DEFAULT_UPLOAD_FOLDER);
        return {
          ...uploaded,
          secure_url: uploaded.url,
        };
      }),
    );

    return {
      count: results.length,
      images: results,
      urls: results.map((r) => r.secure_url),
    };
  }
}
