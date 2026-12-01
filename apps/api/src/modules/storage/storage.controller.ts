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
import { StorageService } from './storage.service';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';

const DEFAULT_UPLOAD_FOLDER = 'boihat/books';

@Controller('uploads')
@UseGuards(JwtAuthGuard)
export class StorageController {
  constructor(private readonly storageService: StorageService) {}

  @Post('image')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  async uploadSingle(@UploadedFile() file: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }
    // Always use fixed whitelisted folder; ignore any client-supplied folder parameter
    return this.storageService.uploadImage(file, DEFAULT_UPLOAD_FOLDER);
  }

  @Post('images')
  @UseInterceptors(
    FilesInterceptor('files', 10, {
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  async uploadMultiple(@UploadedFiles() files: Express.Multer.File[]) {
    if (!files || files.length === 0) {
      throw new BadRequestException('No files uploaded');
    }
    if (files.length > 10) {
      throw new BadRequestException('সর্বোচ্চ ১০টি ছবি আপলোড করা যাবে (Maximum 10 images allowed)');
    }

    const results = await Promise.all(
      files.map((file) => this.storageService.uploadImage(file, DEFAULT_UPLOAD_FOLDER)),
    );

    return {
      count: results.length,
      images: results,
    };
  }
}
