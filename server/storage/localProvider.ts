import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  buildStorageRef,
  generateStorageKey,
  getMimeTypeFromKey,
  getVisibilityForCategory,
  sanitizeStorageKey,
  validateUploadBuffer,
} from './keys.ts';
import type { StorageProvider, StorageVisibility, UploadFileInput, UploadFileResult } from './types.ts';

export class LocalStorageProvider implements StorageProvider {
  readonly driver = 'local' as const;
  readonly baseDir: string;
  private readonly signingSecret: string;
  private readonly defaultTtlSeconds: number;

  constructor(opts: { baseDir?: string; signingSecret?: string; defaultTtlSeconds?: number } = {}) {
    this.baseDir = path.resolve(opts.baseDir || process.env.LOCAL_STORAGE_DIR?.trim() || path.resolve(process.cwd(), 'storage'));
    this.signingSecret =
      opts.signingSecret ||
      process.env.STORAGE_SIGNING_SECRET?.trim() ||
      process.env.SESSION_SECRET?.trim() ||
      crypto.createHash('sha256').update(this.baseDir).digest('hex');
    const ttlRaw = Number(opts.defaultTtlSeconds ?? process.env.STORAGE_SIGNED_URL_TTL_SECONDS ?? 900);
    this.defaultTtlSeconds = Number.isFinite(ttlRaw) && ttlRaw >= 30 ? Math.min(ttlRaw, 3600) : 900;
  }

  private resolveSafePath(visibility: StorageVisibility, rawKey: string): { key: string; fullPath: string } {
    const key = sanitizeStorageKey(rawKey);
    const bucketDir = path.resolve(this.baseDir, visibility);
    const fullPath = path.resolve(bucketDir, key);
    if (!fullPath.startsWith(bucketDir + path.sep)) {
      throw new Error('Caminho de ficheiro inválido.');
    }
    return { key, fullPath };
  }

  private signPayload(visibility: StorageVisibility, key: string, expiresAtSec: number): string {
    return crypto
      .createHmac('sha256', this.signingSecret)
      .update(`${visibility}:${key}:${expiresAtSec}`)
      .digest('hex');
  }

  verifySignedToken(visibility: StorageVisibility, rawKey: string, expiresAtSec: number, signature: string): boolean {
    if (!Number.isFinite(expiresAtSec) || expiresAtSec < Math.floor(Date.now() / 1000)) {
      return false;
    }
    let key: string;
    try {
      key = sanitizeStorageKey(rawKey);
    } catch {
      return false;
    }
    const expected = this.signPayload(visibility, key, expiresAtSec);
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(signature, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  async readFileBuffer(
    visibility: StorageVisibility,
    rawKey: string,
  ): Promise<{ buffer: Buffer; contentType: string } | null> {
    const { key, fullPath } = this.resolveSafePath(visibility, rawKey);
    try {
      const buffer = await fs.readFile(fullPath);
      return { buffer, contentType: getMimeTypeFromKey(key) };
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return null;
      }
      throw err;
    }
  }

  async uploadFile(input: UploadFileInput): Promise<UploadFileResult> {
    const visibility = input.visibility ?? getVisibilityForCategory(input.category);
    const { mimeType, ext } = validateUploadBuffer(input.buffer, input.mimeType, input.category);
    const generatedKey = input.key ? sanitizeStorageKey(input.key) : generateStorageKey(input.category, ext);
    const { key, fullPath } = this.resolveSafePath(visibility, generatedKey);

    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, input.buffer);

    const url = await this.getFileUrl(visibility, key);
    const ref = visibility === 'public' ? url : buildStorageRef('private', key);

    return {
      key,
      visibility,
      bucket: visibility === 'public' ? 'hotel-public' : 'hotel-private',
      ref,
      url,
      contentType: mimeType,
      sizeBytes: input.buffer.length,
    };
  }

  async deleteFile(visibility: StorageVisibility, rawKey: string): Promise<void> {
    const { fullPath } = this.resolveSafePath(visibility, rawKey);
    try {
      await fs.unlink(fullPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        throw err;
      }
    }
  }

  async getFileUrl(visibility: StorageVisibility, rawKey: string, expiresInSeconds?: number): Promise<string> {
    const key = sanitizeStorageKey(rawKey);
    if (visibility === 'public') {
      return `/storage/public/${key}`;
    }
    return this.getSignedUrl('private', key, expiresInSeconds);
  }

  async getSignedUrl(visibility: StorageVisibility, rawKey: string, expiresInSeconds?: number): Promise<string> {
    const key = sanitizeStorageKey(rawKey);
    const ttl =
      expiresInSeconds && expiresInSeconds >= 30
        ? Math.min(Math.round(expiresInSeconds), 3600)
        : this.defaultTtlSeconds;
    const expires = Math.floor(Date.now() / 1000) + ttl;
    const sig = this.signPayload(visibility, key, expires);
    return `/api/storage/local-signed?v=${visibility}&key=${encodeURIComponent(key)}&expires=${expires}&sig=${sig}`;
  }

  async fileExists(visibility: StorageVisibility, rawKey: string): Promise<boolean> {
    const { fullPath } = this.resolveSafePath(visibility, rawKey);
    try {
      await fs.access(fullPath);
      return true;
    } catch {
      return false;
    }
  }
}
