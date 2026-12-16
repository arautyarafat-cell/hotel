import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl as awsGetSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  buildStorageRef,
  generateStorageKey,
  getVisibilityForCategory,
  sanitizeStorageKey,
  validateUploadBuffer,
} from './keys.ts';
import type {
  StorageDriver,
  StorageProvider,
  StorageVisibility,
  UploadFileInput,
  UploadFileResult,
} from './types.ts';

export interface S3StorageConfig {
  driver: Extract<StorageDriver, 'r2' | 's3'>;
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicBucket: string;
  privateBucket: string;
  publicBaseUrl: string;
  forcePathStyle?: boolean;
  defaultSignedUrlTtlSeconds?: number;
}

export function resolveS3ConfigFromEnv(driver: Extract<StorageDriver, 'r2' | 's3'>): S3StorageConfig {
  const accountId = process.env.R2_ACCOUNT_ID?.trim() || '';
  const accessKeyId =
    driver === 's3'
      ? process.env.S3_ACCESS_KEY_ID?.trim() || process.env.R2_ACCESS_KEY_ID?.trim() || ''
      : process.env.R2_ACCESS_KEY_ID?.trim() || '';
  const secretAccessKey =
    driver === 's3'
      ? process.env.S3_SECRET_ACCESS_KEY?.trim() || process.env.R2_SECRET_ACCESS_KEY?.trim() || ''
      : process.env.R2_SECRET_ACCESS_KEY?.trim() || '';

  let endpoint =
    driver === 's3'
      ? process.env.S3_ENDPOINT?.trim() || process.env.R2_ENDPOINT?.trim() || ''
      : process.env.R2_ENDPOINT?.trim() || '';

  if (!endpoint && driver === 'r2' && accountId) {
    endpoint = `https://${accountId}.r2.cloudflarestorage.com`;
  }

  const region =
    driver === 's3'
      ? process.env.S3_REGION?.trim() || process.env.R2_REGION?.trim() || 'us-east-1'
      : process.env.R2_REGION?.trim() || 'auto';

  const publicBucket =
    driver === 's3'
      ? process.env.S3_PUBLIC_BUCKET?.trim() || process.env.R2_PUBLIC_BUCKET?.trim() || 'hotel-public'
      : process.env.R2_PUBLIC_BUCKET?.trim() || 'hotel-public';

  const privateBucket =
    driver === 's3'
      ? process.env.S3_PRIVATE_BUCKET?.trim() || process.env.R2_PRIVATE_BUCKET?.trim() || 'hotel-private'
      : process.env.R2_PRIVATE_BUCKET?.trim() || 'hotel-private';

  const rawPublicUrl =
    driver === 's3'
      ? process.env.S3_PUBLIC_URL?.trim() || process.env.R2_PUBLIC_URL?.trim() || ''
      : process.env.R2_PUBLIC_URL?.trim() || '';

  const publicBaseUrl = rawPublicUrl.replace(/\/+$/, '');

  const forcePathStyle =
    process.env.S3_FORCE_PATH_STYLE?.trim().toLowerCase() === 'true' || driver === 's3';

  const ttlRaw = Number(process.env.STORAGE_SIGNED_URL_TTL_SECONDS || 900);
  const defaultSignedUrlTtlSeconds = Number.isFinite(ttlRaw) && ttlRaw >= 60 ? Math.min(ttlRaw, 3600) : 900;

  if (!accessKeyId || !secretAccessKey || !endpoint) {
    throw new Error(
      `[Aurelia HMS] Configuração incompleta para armazenamento ${driver.toUpperCase()}: defina endpoint/accountId, accessKeyId e secretAccessKey nas variáveis de ambiente.`,
    );
  }

  return {
    driver,
    endpoint,
    region,
    accessKeyId,
    secretAccessKey,
    publicBucket,
    privateBucket,
    publicBaseUrl,
    forcePathStyle,
    defaultSignedUrlTtlSeconds,
  };
}

export class S3StorageProvider implements StorageProvider {
  readonly driver: Extract<StorageDriver, 'r2' | 's3'>;
  private readonly client: S3Client;
  private readonly config: S3StorageConfig;

  constructor(config: S3StorageConfig) {
    this.driver = config.driver;
    this.config = config;
    this.client = new S3Client({
      region: config.region,
      endpoint: config.endpoint,
      forcePathStyle: Boolean(config.forcePathStyle),
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
      // Avoid incompatible extra checksum headers on Cloudflare R2 presigned requests
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  private getBucket(visibility: StorageVisibility): string {
    return visibility === 'public' ? this.config.publicBucket : this.config.privateBucket;
  }

  async uploadFile(input: UploadFileInput): Promise<UploadFileResult> {
    const visibility = input.visibility ?? getVisibilityForCategory(input.category);
    const { mimeType, ext } = validateUploadBuffer(input.buffer, input.mimeType, input.category);
    const key = input.key ? sanitizeStorageKey(input.key) : generateStorageKey(input.category, ext);
    const bucket = this.getBucket(visibility);

    await this.client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: input.buffer,
        ContentType: mimeType,
        ContentLength: input.buffer.length,
        CacheControl: visibility === 'public' ? 'public, max-age=31536000, immutable' : 'private, no-store',
        Metadata: input.metadata,
      }),
    );

    const url = await this.getFileUrl(visibility, key);
    const ref = visibility === 'public' ? url : buildStorageRef('private', key);

    return {
      key,
      visibility,
      bucket,
      ref,
      url,
      contentType: mimeType,
      sizeBytes: input.buffer.length,
    };
  }

  async deleteFile(visibility: StorageVisibility, rawKey: string): Promise<void> {
    const key = sanitizeStorageKey(rawKey);
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.getBucket(visibility),
        Key: key,
      }),
    );
  }

  async getFileUrl(visibility: StorageVisibility, rawKey: string, expiresInSeconds?: number): Promise<string> {
    const key = sanitizeStorageKey(rawKey);
    if (visibility === 'public') {
      if (this.config.publicBaseUrl) {
        return `${this.config.publicBaseUrl}/${key}`;
      }
      return `/api/storage/public/${key}`;
    }
    return this.getSignedUrl('private', key, expiresInSeconds);
  }

  async getSignedUrl(visibility: StorageVisibility, rawKey: string, expiresInSeconds?: number): Promise<string> {
    const key = sanitizeStorageKey(rawKey);
    const ttl =
      expiresInSeconds && expiresInSeconds >= 30
        ? Math.min(Math.round(expiresInSeconds), 3600)
        : (this.config.defaultSignedUrlTtlSeconds ?? 900);

    const command = new GetObjectCommand({
      Bucket: this.getBucket(visibility),
      Key: key,
    });
    return awsGetSignedUrl(this.client, command, { expiresIn: ttl });
  }

  async fileExists(visibility: StorageVisibility, rawKey: string): Promise<boolean> {
    const key = sanitizeStorageKey(rawKey);
    try {
      await this.client.send(
        new HeadObjectCommand({
          Bucket: this.getBucket(visibility),
          Key: key,
        }),
      );
      return true;
    } catch (err) {
      const anyErr = err as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (anyErr?.name === 'NotFound' || anyErr?.name === 'NoSuchKey' || anyErr?.$metadata?.httpStatusCode === 404) {
        return false;
      }
      throw err;
    }
  }

  async getPublicObjectBuffer(rawKey: string): Promise<{ body: Uint8Array; contentType: string } | null> {
    const key = sanitizeStorageKey(rawKey);
    try {
      const res = await this.client.send(
        new GetObjectCommand({
          Bucket: this.config.publicBucket,
          Key: key,
        }),
      );
      if (!res.Body) return null;
      const bytes = await res.Body.transformToByteArray();
      return {
        body: bytes,
        contentType: res.ContentType || 'application/octet-stream',
      };
    } catch (err) {
      const anyErr = err as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (anyErr?.name === 'NoSuchKey' || anyErr?.name === 'NotFound' || anyErr?.$metadata?.httpStatusCode === 404) {
        return null;
      }
      throw err;
    }
  }
}
