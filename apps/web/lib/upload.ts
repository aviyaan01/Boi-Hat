import { getApiBaseUrl } from './api';

export type UploadFolder = 'boihat/books' | 'boihat/avatars' | 'boihat/shops' | 'books' | 'avatars' | 'shops';

export interface UploadedImageResult {
  url: string;
  publicId?: string;
}

export interface UploadImagesOptions {
  folder?: UploadFolder;
  token?: string;
  onProgress?: (percent: number) => void;
}

const MAX_DIMENSION = 1600;
const TARGET_SIZE_BYTES = 1024 * 1024; // ~1MB

function isHeicFile(file: File): boolean {
  const type = file.type.toLowerCase();
  return type === 'image/heic' || type === 'image/heif' || /\.(heic|heif)$/i.test(file.name);
}

async function decodeImageToCanvas(file: File): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    if (isHeicFile(file)) {
      throw new Error(
        'HEIC ছবি ব্রাউজারে রূপান্তর করা যায়নি। অনুগ্রহ করে JPG, PNG বা WebP ব্যবহার করুন (Could not convert HEIC image; please use JPG, PNG, or WebP)',
      );
    }
    throw new Error('ছবিটি পড়া যায়নি (Failed to decode image file)');
  }

  let { width, height } = bitmap;
  if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
    const scale = Math.min(MAX_DIMENSION / width, MAX_DIMENSION / height);
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('ক্যানভাস তৈরি করা যায়নি (Canvas 2D context unavailable)');
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return { canvas, width, height };
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) reject(new Error('ছবি কম্প্রেস করা যায়নি (Failed to compress image)'));
        else resolve(blob);
      },
      mimeType,
      quality,
    );
  });
}

async function prepareImageForUpload(file: File): Promise<File> {
  const heic = isHeicFile(file);
  const needsResizeOrCompress = heic || file.size > TARGET_SIZE_BYTES || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type);

  if (!needsResizeOrCompress) {
    return file;
  }

  const { canvas } = await decodeImageToCanvas(file);
  // Convert HEIC (and large images) to JPEG
  const outMime = heic || file.type !== 'image/png' ? 'image/jpeg' : 'image/png';
  let blob = await canvasToBlob(canvas, outMime, 0.85);

  for (const quality of [0.72, 0.6, 0.5]) {
    if (blob.size <= TARGET_SIZE_BYTES) break;
    blob = await canvasToBlob(canvas, 'image/jpeg', quality);
  }

  const baseName = file.name.replace(/\.[^.]+$/, '') || 'image';
  const ext = blob.type === 'image/png' ? 'png' : 'jpg';
  return new File([blob], `${baseName}.${ext}`, { type: blob.type });
}

export async function uploadImages(
  files: File[],
  options: UploadImagesOptions = {},
): Promise<UploadedImageResult[]> {
  if (!files || files.length === 0) {
    throw new Error('অনুগ্রহ করে অন্তত একটি ছবি নির্বাচন করুন (Please select at least one image)');
  }
  if (files.length > 8) {
    throw new Error('সর্বোচ্চ ৮টি ছবি আপলোড করা যাবে (Maximum 8 images allowed)');
  }

  const token =
    options.token ??
    (typeof window !== 'undefined' ? localStorage.getItem('boi_hat_access_token') : null);

  if (!token) {
    throw new Error('ছবি আপলোড করতে লগইন করুন (Please sign in to upload images)');
  }

  const folder = options.folder ?? 'boihat/books';
  options.onProgress?.(5);

  const preparedFiles: File[] = [];
  for (let i = 0; i < files.length; i++) {
    preparedFiles.push(await prepareImageForUpload(files[i]));
    options.onProgress?.(Math.round(((i + 1) / files.length) * 30));
  }

  const formData = new FormData();
  for (const file of preparedFiles) {
    formData.append('files', file);
  }

  const url = `${getApiBaseUrl()}/uploads/images?folder=${encodeURIComponent(folder)}`;

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        const uploadPct = 30 + Math.round((event.loaded / event.total) * 65);
        options.onProgress?.(Math.min(95, uploadPct));
      }
    };

    xhr.onload = () => {
      options.onProgress?.(100);
      try {
        const json = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300) {
          const payload = json.data ?? json;
          resolve(Array.isArray(payload.images) ? payload.images : []);
          return;
        }
        const msg =
          json?.error?.message ||
          (Array.isArray(json?.message) ? json.message.join(', ') : json?.message) ||
          `ছবি আপলোড ব্যর্থ হয়েছে (Upload failed with HTTP ${xhr.status})`;
        reject(new Error(msg));
      } catch {
        reject(new Error(`ছবি আপলোড ব্যর্থ হয়েছে (HTTP ${xhr.status})`));
      }
    };

    xhr.onerror = () => {
      reject(new Error('নেটওয়ার্ক ত্রুটি: সার্ভারে সংযোগ করা যায়নি (Network error during upload)'));
    };

    xhr.send(formData);
  });
}
