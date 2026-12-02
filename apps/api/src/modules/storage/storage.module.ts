import { Module } from '@nestjs/common';
import { StorageController } from './storage.controller';
import { StorageService } from './storage.service';
import { CloudinaryStorageProvider } from './cloudinary-storage.provider';
import { LocalStorageProvider } from './local-storage.provider';
import { NeonStorageProvider } from './neon-storage.provider';

@Module({
  controllers: [StorageController],
  providers: [
    CloudinaryStorageProvider,
    LocalStorageProvider,
    NeonStorageProvider,
    StorageService,
  ],
  exports: [
    StorageService,
    CloudinaryStorageProvider,
    LocalStorageProvider,
    NeonStorageProvider,
  ],
})
export class StorageModule {}
