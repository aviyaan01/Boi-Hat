import { Injectable, Logger, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3';
import { v4 as uuidv4 } from 'uuid';
import { StorageProvider, StorageUploadResult } from './storage.interface';

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

@Injectable()
export class NeonStorageProvider implements StorageProvider {
  private readonly logger = new Logger(NeonStorageProvider.name);
  private readonly bucket: string;
  private client: S3Client | null = null;

  constructor(private readonly configService: ConfigService) {
    this.bucket =
      this.configService.get<string>('NEON_STORAGE_BUCKET') ||
      process.env.NEON_STORAGE_BUCKET ||
      'book-images';
  }

  private getEndpoint(): string {
    return (
      this.configService.get<string>('AWS_ENDPOINT_URL_S3') ||
      process.env.AWS_ENDPOINT_URL_S3 ||
      ''
    ).replace(/\/+$/, '');
  }

  isConfigured(): boolean {
    const endpoint = this.getEndpoint();
    const keyId = this.configService.get<string>('AWS_ACCESS_KEY_ID') || process.env.AWS_ACCESS_KEY_ID;
    const secret =
      this.configService.get<string>('AWS_SECRET_ACCESS_KEY') ||
      process.env.AWS_SECRET_ACCESS_KEY;
    return Boolean(endpoint && keyId && secret);
  }

  private getClient(): S3Client {
    if (!this.client) {
      const endpoint = this.getEndpoint();
      const region =
        this.configService.get<string>('AWS_REGION') || process.env.AWS_REGION || 'us-east-2';
      const accessKeyId =
        this.configService.get<string>('AWS_ACCESS_KEY_ID') || process.env.AWS_ACCESS_KEY_ID || '';
      const secretAccessKey =
        this.configService.get<string>('AWS_SECRET_ACCESS_KEY') ||
        process.env.AWS_SECRET_ACCESS_KEY ||
        '';

      // Per neon-object-storage skill: Neon requires path-style addressing (forcePathStyle: true)
      this.client = new S3Client({
        endpoint,
        region,
        forcePathStyle: true,
        credentials: { accessKeyId, secretAccessKey },
      });
    }
    return this.client;
  }

  async uploadImage(
    file: Express.Multer.File,
    folder = 'boihat/books',
  ): Promise<StorageUploadResult> {
    if (!this.isConfigured()) {
      throw new InternalServerErrorException(
        'Neon Object Storage is not configured (missing AWS_ENDPOINT_URL_S3 / AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY).',
      );
    }

    const ext = MIME_TO_EXT[file.mimetype] || 'jpg';
    const key = `${folder}/${uuidv4()}.${ext}`;

    try {
      await this.getClient().send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: file.buffer,
          ContentType: file.mimetype,
          CacheControl: 'public, max-age=31536000, immutable',
        }),
      );

      const publicUrl = `${this.getEndpoint()}/${this.bucket}/${key}`;
      return {
        url: publicUrl,
        publicId: key,
      };
    } catch (err: any) {
      this.logger.error(`Neon Object Storage upload failed: ${err?.message || err}`);
      throw new InternalServerErrorException('Neon Object Storage upload failed');
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      await this.getClient().send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      );
      return true;
    } catch {
      return false;
    }
  }

  async deleteImage(publicId: string): Promise<boolean> {
    if (!this.isConfigured()) return false;
    try {
      await this.getClient().send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: publicId,
        }),
      );
      return true;
    } catch (err: any) {
      this.logger.warn(`Neon Object Storage delete failed for ${publicId}: ${err?.message}`);
      return false;
    }
  }
}
