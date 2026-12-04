import { Injectable, Logger, OnModuleInit, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StorageProvider, StorageUploadResult } from './storage.interface';
import { CloudinaryStorageProvider } from './cloudinary-storage.provider';
import { LocalStorageProvider } from './local-storage.provider';
import { NeonStorageProvider } from './neon-storage.provider';

const ALLOWED_UPLOAD_FOLDERS = new Set(['boihat/books', 'boihat/avatars', 'boihat/shops']);
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

export function detectImageMimeByMagicBytes(buffer: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (!buffer || buffer.length < 12) {
    return null;
  }
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

@Injectable()
export class StorageService implements StorageProvider, OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private activeProvider: StorageProvider;

  constructor(
    private readonly configService: ConfigService,
    private readonly cloudinaryProvider: CloudinaryStorageProvider,
    private readonly localProvider: LocalStorageProvider,
    private readonly neonProvider: NeonStorageProvider,
  ) {
    this.activeProvider = this.localProvider;
  }

  onModuleInit() {
    const isProduction = (this.configService.get<string>('NODE_ENV') ?? process.env.NODE_ENV) === 'production';
    const providerName = (
      this.configService.get<string>('STORAGE_PROVIDER') ??
      process.env.STORAGE_PROVIDER ??
      (this.neonProvider.isConfigured() ? 'neon' : isProduction ? 'cloudinary' : 'local')
    ).toLowerCase();

    if (providerName === 'neon') {
      this.activeProvider = this.neonProvider;
      this.logger.log('✓ StorageService active provider: Neon Object Storage (S3-compatible)');
    } else if (providerName === 'cloudinary') {
      this.activeProvider = this.cloudinaryProvider;
      this.logger.log('✓ StorageService active provider: Cloudinary');
    } else {
      if (isProduction) {
        this.logger.warn('WARNING: Running local disk storage in production! Local disk is ephemeral on Render.');
      }
      this.activeProvider = this.localProvider;
      this.logger.log('StorageService active provider: Local Disk');
    }
  }

  async uploadImage(file: Express.Multer.File, folder = 'boihat/books'): Promise<StorageUploadResult> {
    if (!file || !file.buffer) {
      throw new BadRequestException('No image file buffer provided for upload');
    }
    if (file.size > MAX_UPLOAD_BYTES || file.buffer.length > MAX_UPLOAD_BYTES) {
      throw new BadRequestException('ছবির সাইজ সর্বোচ্চ ১৫ মেগাবাইট (MB) হতে পারে (Max 15 MB per image)');
    }

    // Validate real file type by magic bytes (never trust client Content-Type alone)
    const detectedMime = detectImageMimeByMagicBytes(file.buffer);
    if (!detectedMime) {
      throw new BadRequestException('অবৈধ ছবির ফাইল। শুধুমাত্র আসল JPG, PNG এবং WebP ছবি আপলোড করা যাবে');
    }

    // Enforce fixed folder whitelist; ignore any non-whitelisted folder value
    const safeFolder = ALLOWED_UPLOAD_FOLDERS.has(folder) ? folder : 'boihat/books';

    const validatedFile: Express.Multer.File = {
      ...file,
      mimetype: detectedMime,
    };

    return this.activeProvider.uploadImage(validatedFile, safeFolder);
  }

  async deleteImage(publicId: string): Promise<boolean> {
    return this.activeProvider.deleteImage(publicId);
  }
}
