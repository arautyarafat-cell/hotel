import { LocalStorageProvider } from './localProvider.ts';
import { resolveS3ConfigFromEnv, S3StorageProvider } from './s3Provider.ts';
import type { StorageDriver, StorageProvider, StorageVisibility, UploadFileInput, UploadFileResult } from './types.ts';

export * from './keys.ts';
export * from './types.ts';
export { LocalStorageProvider } from './localProvider.ts';
export { S3StorageProvider, resolveS3ConfigFromEnv } from './s3Provider.ts';

let cachedProvider: StorageProvider | null = null;
let cachedKey = '';

export function resolveStorageDriverFromEnv(): StorageDriver {
  const explicit = process.env.STORAGE_DRIVER?.trim().toLowerCase();
  if (explicit === 'r2' || explicit === 's3' || explicit === 'local') {
    return explicit;
  }
  if (process.env.R2_ACCESS_KEY_ID?.trim() && process.env.R2_SECRET_ACCESS_KEY?.trim()) {
    return 'r2';
  }
  if (process.env.S3_ACCESS_KEY_ID?.trim() && process.env.S3_SECRET_ACCESS_KEY?.trim()) {
    return 's3';
  }
  return 'local';
}

export function createStorageProvider(driver = resolveStorageDriverFromEnv()): StorageProvider {
  if (driver === 'r2' || driver === 's3') {
    return new S3StorageProvider(resolveS3ConfigFromEnv(driver));
  }
  return new LocalStorageProvider();
}

export function getStorageProvider(): StorageProvider {
  const driver = resolveStorageDriverFromEnv();
  const sig = `${driver}|${process.env.R2_ENDPOINT || ''}|${process.env.R2_PUBLIC_URL || ''}|${process.env.LOCAL_STORAGE_DIR || ''}`;
  if (!cachedProvider || cachedKey !== sig) {
    cachedProvider = createStorageProvider(driver);
    cachedKey = sig;
  }
  return cachedProvider;
}

export function resetStorageProviderCache(): void {
  cachedProvider = null;
  cachedKey = '';
}

export function uploadFile(input: UploadFileInput): Promise<UploadFileResult> {
  return getStorageProvider().uploadFile(input);
}

export function deleteFile(visibility: StorageVisibility, key: string): Promise<void> {
  return getStorageProvider().deleteFile(visibility, key);
}

export function getFileUrl(visibility: StorageVisibility, key: string, expiresInSeconds?: number): Promise<string> {
  return getStorageProvider().getFileUrl(visibility, key, expiresInSeconds);
}

export function getSignedUrl(visibility: StorageVisibility, key: string, expiresInSeconds?: number): Promise<string> {
  return getStorageProvider().getSignedUrl(visibility, key, expiresInSeconds);
}

export function fileExists(visibility: StorageVisibility, key: string): Promise<boolean> {
  return getStorageProvider().fileExists(visibility, key);
}
