import { apiFetch } from './api';
import { processImageForUpload, type ImageCategory } from './imageProcessor';

export interface UploadedMediaResponse {
  ok: boolean;
  key: string;
  visibility: 'public' | 'private';
  bucket: string;
  ref: string;
  url: string;
  contentType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
}

interface SignedCacheEntry {
  url: string;
  expiresAtMs: number;
}

const signedUrlCache = new Map<string, SignedCacheEntry>();
const inFlightSignedRequests = new Map<string, Promise<string>>();

export function clearStorageUrlCache(): void {
  signedUrlCache.clear();
  inFlightSignedRequests.clear();
}

export function isManagedStorageRef(value: string | null | undefined): boolean {
  return Boolean(value && /^storage:\/\/(public|private)\//.test(value.trim()));
}

function cacheSignedUrl(ref: string, url: string, expiresInSeconds = 900): void {
  // Keep 80% of server TTL to avoid returning near-expired URLs
  const safeMs = Math.max(30_000, Math.floor(expiresInSeconds * 0.8) * 1000);
  signedUrlCache.set(ref, {
    url,
    expiresAtMs: Date.now() + safeMs,
  });
}

export async function uploadMediaFile(
  file: File,
  category: ImageCategory,
): Promise<UploadedMediaResponse> {
  let fileToUpload = file;
  let width: number | undefined;
  let height: number | undefined;

  if (file.type.startsWith('image/')) {
    const processed = await processImageForUpload(file, category);
    fileToUpload = processed.file;
    width = processed.width;
    height = processed.height;
  } else if (file.type === 'application/pdf') {
    if (category !== 'documents') {
      throw new Error('Ficheiros PDF só são permitidos no envio de documentos.');
    }
    if (file.size > 10 * 1024 * 1024) {
      throw new Error('O documento PDF excede o limite máximo de 10 MB.');
    }
  } else {
    throw new Error('Tipo de ficheiro não suportado.');
  }

  const formData = new FormData();
  formData.append('category', category);
  formData.append('file', fileToUpload, fileToUpload.name);

  const res = await apiFetch<UploadedMediaResponse>('/api/storage/upload', {
    method: 'POST',
    body: formData,
  });

  if (res.visibility === 'private' && res.ref && res.url) {
    cacheSignedUrl(res.ref, res.url, 900);
  }

  return { ...res, width, height };
}

export async function resolveStorageUrl(refOrUrl: string | null | undefined): Promise<string> {
  if (!refOrUrl) return '';
  const trimmed = refOrUrl.trim();
  if (!trimmed) return '';
  if (!isManagedStorageRef(trimmed)) {
    return trimmed;
  }

  const cached = signedUrlCache.get(trimmed);
  if (cached && cached.expiresAtMs > Date.now()) {
    return cached.url;
  }

  const existing = inFlightSignedRequests.get(trimmed);
  if (existing) {
    return existing;
  }

  const req = apiFetch<{ url: string; expiresInSeconds?: number }>(
    `/api/storage/signed-url?ref=${encodeURIComponent(trimmed)}`,
  )
    .then((res) => {
      cacheSignedUrl(trimmed, res.url, res.expiresInSeconds ?? 900);
      return res.url;
    })
    .finally(() => {
      inFlightSignedRequests.delete(trimmed);
    });

  inFlightSignedRequests.set(trimmed, req);
  return req;
}

export async function prefetchStorageUrls(refs: Array<string | null | undefined>): Promise<void> {
  const missing = Array.from(
    new Set(
      refs
        .filter((r): r is string => isManagedStorageRef(r))
        .map((r) => r.trim())
        .filter((r) => {
          const cached = signedUrlCache.get(r);
          return !cached || cached.expiresAtMs <= Date.now();
        }),
    ),
  );
  if (missing.length === 0) return;

  for (let i = 0; i < missing.length; i += 50) {
    const chunk = missing.slice(i, i + 50);
    const res = await apiFetch<{ urls: Record<string, string>; expiresInSeconds?: number }>(
      '/api/storage/signed-urls',
      {
        method: 'POST',
        body: JSON.stringify({ refs: chunk }),
      },
    );
    const ttl = res.expiresInSeconds ?? 900;
    for (const [ref, url] of Object.entries(res.urls || {})) {
      if (url) cacheSignedUrl(ref, url, ttl);
    }
  }
}

export async function openStorageDocument(refOrUrl: string, fileName?: string): Promise<void> {
  const resolved = await resolveStorageUrl(refOrUrl);
  if (!resolved) return;
  const link = document.createElement('a');
  link.href = resolved;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  if (fileName) {
    link.download = fileName;
  }
  document.body.appendChild(link);
  link.click();
  link.remove();
}
