import crypto from 'node:crypto';
import { CATEGORY_VISIBILITY, type StorageCategory, type StorageVisibility } from './types.ts';

const MIME_TO_EXT: Record<string, string> = {
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
};

const EXT_TO_MIME: Record<string, string> = {
  webp: 'image/webp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  pdf: 'application/pdf',
};

export function isValidStorageCategory(value: string): value is StorageCategory {
  return Object.prototype.hasOwnProperty.call(CATEGORY_VISIBILITY, value);
}

export function getVisibilityForCategory(category: StorageCategory): StorageVisibility {
  return CATEGORY_VISIBILITY[category];
}

export function sanitizeStorageKey(rawKey: string): string {
  const normalized = rawKey.replace(/\\/g, '/').trim().replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0')) {
    throw new Error('Chave de armazenamento inválida.');
  }
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0 || segments.some((s) => s === '.' || s === '..' || !/^[a-zA-Z0-9._-]+$/.test(s))) {
    throw new Error('Chave de armazenamento contém caracteres ou segmentos inválidos.');
  }
  return segments.join('/');
}

export function detectFileMimeByMagicBytes(buffer: Buffer, declaredMime: string): string | null {
  const mime = declaredMime.trim().toLowerCase();
  if (buffer.length < 4) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  // GIF: GIF87a / GIF89a
  if (buffer.subarray(0, 4).toString('ascii') === 'GIF8') {
    return 'image/gif';
  }

  // WEBP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  // PDF: %PDF-
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'application/pdf';
  }

  // Fallback check if declared mime is known but magic bytes didn't match -> reject spoofing
  void mime;
  return null;
}

export function validateUploadBuffer(
  buffer: Buffer,
  declaredMime: string,
  category: StorageCategory,
): { mimeType: string; ext: string } {
  const detected = detectFileMimeByMagicBytes(buffer, declaredMime);
  if (!detected) {
    throw new Error('Formato de ficheiro inválido ou corrompido. Envie uma imagem (WebP, PNG, JPG, GIF) ou PDF válido.');
  }

  if (detected === 'application/pdf' && category !== 'documents') {
    throw new Error('Ficheiros PDF só são permitidos na categoria de documentos.');
  }

  const ext = MIME_TO_EXT[detected];
  if (!ext) {
    throw new Error('Tipo de ficheiro não suportado.');
  }

  return { mimeType: detected, ext };
}

export function generateStorageKey(category: StorageCategory, ext: string): string {
  const now = new Date();
  const year = String(now.getUTCFullYear());
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  const cleanExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
  return `${category}/${year}/${month}/${crypto.randomUUID()}.${cleanExt}`;
}

export function getMimeTypeFromKey(key: string): string {
  const ext = key.split('.').pop()?.toLowerCase() || '';
  return EXT_TO_MIME[ext] || 'application/octet-stream';
}

export function parseStorageRef(
  refOrUrl: string | null | undefined,
): { visibility: StorageVisibility; key: string } | null {
  if (!refOrUrl) return null;
  const trimmed = refOrUrl.trim();
  if (trimmed.startsWith('storage://private/')) {
    return {
      visibility: 'private',
      key: sanitizeStorageKey(trimmed.slice('storage://private/'.length)),
    };
  }
  if (trimmed.startsWith('storage://public/')) {
    return {
      visibility: 'public',
      key: sanitizeStorageKey(trimmed.slice('storage://public/'.length)),
    };
  }
  return null;
}

export function buildStorageRef(visibility: StorageVisibility, key: string): string {
  return `storage://${visibility}/${sanitizeStorageKey(key)}`;
}
