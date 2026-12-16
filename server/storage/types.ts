export type StorageVisibility = 'public' | 'private';

export type StorageDriver = 'r2' | 'local' | 's3';

export type StorageCategory =
  | 'rooms'
  | 'facilities'
  | 'common-areas'
  | 'logos'
  | 'institutional'
  | 'guests'
  | 'employees'
  | 'documents'
  | 'avatars';

export const CATEGORY_VISIBILITY: Record<StorageCategory, StorageVisibility> = {
  rooms: 'public',
  facilities: 'public',
  'common-areas': 'public',
  logos: 'public',
  institutional: 'public',
  guests: 'private',
  employees: 'private',
  documents: 'private',
  avatars: 'private',
};

export interface UploadFileInput {
  buffer: Buffer;
  mimeType: string;
  originalName?: string;
  category: StorageCategory;
  visibility?: StorageVisibility;
  key?: string;
  metadata?: Record<string, string>;
}

export interface UploadFileResult {
  key: string;
  visibility: StorageVisibility;
  bucket: string;
  /** Canonical reference stored in PostgreSQL (public URL for public assets, storage://private/<key> for private assets) */
  ref: string;
  /** Immediately usable URL (public URL for public assets, temporary signed URL for private assets) */
  url: string;
  contentType: string;
  sizeBytes: number;
}

export interface StorageProvider {
  readonly driver: StorageDriver;
  uploadFile(input: UploadFileInput): Promise<UploadFileResult>;
  deleteFile(visibility: StorageVisibility, key: string): Promise<void>;
  getFileUrl(visibility: StorageVisibility, key: string, expiresInSeconds?: number): Promise<string>;
  getSignedUrl(visibility: StorageVisibility, key: string, expiresInSeconds?: number): Promise<string>;
  fileExists(visibility: StorageVisibility, key: string): Promise<boolean>;
}
