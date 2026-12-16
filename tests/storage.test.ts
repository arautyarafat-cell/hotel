import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  CATEGORY_VISIBILITY,
  LocalStorageProvider,
  parseStorageRef,
  resetStorageProviderCache,
  resolveS3ConfigFromEnv,
  resolveStorageDriverFromEnv,
  S3StorageProvider,
  sanitizeStorageKey,
  validateUploadBuffer,
} from '../server/storage/index.ts';

// Minimal valid 1x1 WebP (RIFF....WEBP header) and PDF fixtures for magic-byte validation
const SAMPLE_WEBP_BUFFER = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c,
  0x0d, 0x00, 0x00, 0x00, 0x2f, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
]);
const SAMPLE_PDF_BUFFER = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'utf8');

test('category visibility enforces strict separation between hotel-public and hotel-private', () => {
  assert.equal(CATEGORY_VISIBILITY.rooms, 'public');
  assert.equal(CATEGORY_VISIBILITY.facilities, 'public');
  assert.equal(CATEGORY_VISIBILITY['common-areas'], 'public');
  assert.equal(CATEGORY_VISIBILITY.logos, 'public');
  assert.equal(CATEGORY_VISIBILITY.institutional, 'public');

  assert.equal(CATEGORY_VISIBILITY.guests, 'private');
  assert.equal(CATEGORY_VISIBILITY.employees, 'private');
  assert.equal(CATEGORY_VISIBILITY.documents, 'private');
  assert.equal(CATEGORY_VISIBILITY.avatars, 'private');
});

test('storage key sanitization and magic-byte validation block traversal and MIME spoofing', () => {
  assert.equal(sanitizeStorageKey('/rooms/2026/12/photo.webp'), 'rooms/2026/12/photo.webp');
  assert.throws(() => sanitizeStorageKey('../secret.txt'));
  assert.throws(() => sanitizeStorageKey('rooms/../../etc/passwd'));
  assert.throws(() => sanitizeStorageKey(''));

  const validImg = validateUploadBuffer(SAMPLE_WEBP_BUFFER, 'image/webp', 'rooms');
  assert.equal(validImg.mimeType, 'image/webp');
  assert.equal(validImg.ext, 'webp');

  const validPdf = validateUploadBuffer(SAMPLE_PDF_BUFFER, 'application/pdf', 'documents');
  assert.equal(validPdf.mimeType, 'application/pdf');
  assert.equal(validPdf.ext, 'pdf');

  // PDF must be rejected outside documents category
  assert.throws(() => validateUploadBuffer(SAMPLE_PDF_BUFFER, 'application/pdf', 'rooms'));

  // Spoofed plain text masquerading as image/webp must be rejected
  assert.throws(() => validateUploadBuffer(Buffer.from('not-an-image'), 'image/webp', 'guests'));

  assert.deepEqual(parseStorageRef('storage://private/guests/2026/12/a.webp'), {
    visibility: 'private',
    key: 'guests/2026/12/a.webp',
  });
  assert.equal(parseStorageRef('https://cdn.example.com/rooms/a.webp'), null);
});

test('LocalStorageProvider handles public/private upload, signed URL verification, exists, and delete', async (t) => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aurelia-storage-test-'));
  t.after(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  const provider = new LocalStorageProvider({
    baseDir: tempDir,
    signingSecret: 'unit-test-signing-secret-32-characters',
    defaultTtlSeconds: 300,
  });

  const publicUpload = await provider.uploadFile({
    buffer: SAMPLE_WEBP_BUFFER,
    mimeType: 'image/webp',
    category: 'rooms',
  });
  assert.equal(publicUpload.visibility, 'public');
  assert.equal(publicUpload.bucket, 'hotel-public');
  assert.ok(publicUpload.url.startsWith('/storage/public/rooms/'));
  assert.equal(publicUpload.ref, publicUpload.url);
  assert.equal(await provider.fileExists('public', publicUpload.key), true);

  const privateUpload = await provider.uploadFile({
    buffer: SAMPLE_WEBP_BUFFER,
    mimeType: 'image/webp',
    category: 'guests',
  });
  assert.equal(privateUpload.visibility, 'private');
  assert.equal(privateUpload.bucket, 'hotel-private');
  assert.equal(privateUpload.ref, `storage://private/${privateUpload.key}`);
  assert.ok(privateUpload.url.startsWith('/api/storage/local-signed?'));
  assert.equal(await provider.fileExists('private', privateUpload.key), true);

  // Verify HMAC signed URL token parsing
  const parsedUrl = new URL(privateUpload.url, 'http://localhost');
  const sig = parsedUrl.searchParams.get('sig') || '';
  const expires = Number(parsedUrl.searchParams.get('expires'));
  const key = parsedUrl.searchParams.get('key') || '';
  assert.equal(provider.verifySignedToken('private', key, expires, sig), true);
  assert.equal(provider.verifySignedToken('private', key, expires - 10000, sig), false);
  assert.equal(provider.verifySignedToken('private', key, expires, `${sig.slice(0, -1)}0`), false);

  await provider.deleteFile('private', privateUpload.key);
  assert.equal(await provider.fileExists('private', privateUpload.key), false);
});

test('S3StorageProvider and env driver resolution support Cloudflare R2 public and private URLs', async () => {
  const prevEnv = {
    STORAGE_DRIVER: process.env.STORAGE_DRIVER,
    R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID,
    R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
    R2_ENDPOINT: process.env.R2_ENDPOINT,
    R2_PUBLIC_BUCKET: process.env.R2_PUBLIC_BUCKET,
    R2_PRIVATE_BUCKET: process.env.R2_PRIVATE_BUCKET,
    R2_PUBLIC_URL: process.env.R2_PUBLIC_URL,
  };

  try {
    process.env.STORAGE_DRIVER = 'r2';
    process.env.R2_ACCOUNT_ID = 'acct123';
    process.env.R2_ACCESS_KEY_ID = 'key123';
    process.env.R2_SECRET_ACCESS_KEY = 'secret123';
    process.env.R2_ENDPOINT = '';
    process.env.R2_PUBLIC_BUCKET = 'hotel-public';
    process.env.R2_PRIVATE_BUCKET = 'hotel-private';
    process.env.R2_PUBLIC_URL = 'https://cdn.hotel.ao/';
    resetStorageProviderCache();

    assert.equal(resolveStorageDriverFromEnv(), 'r2');
    const cfg = resolveS3ConfigFromEnv('r2');
    assert.equal(cfg.endpoint, 'https://acct123.r2.cloudflarestorage.com');
    assert.equal(cfg.publicBucket, 'hotel-public');
    assert.equal(cfg.privateBucket, 'hotel-private');
    assert.equal(cfg.publicBaseUrl, 'https://cdn.hotel.ao');

    const s3 = new S3StorageProvider(cfg);
    assert.equal(await s3.getFileUrl('public', 'rooms/2026/12/a.webp'), 'https://cdn.hotel.ao/rooms/2026/12/a.webp');

    const signedPrivate = await s3.getFileUrl('private', 'guests/2026/12/g.webp', 120);
    const signedParsed = new URL(signedPrivate);
    assert.equal(signedParsed.protocol, 'https:');
    assert.ok(signedParsed.hostname.endsWith('acct123.r2.cloudflarestorage.com'));
    assert.ok(signedPrivate.includes('hotel-private'));
    assert.ok(!signedPrivate.includes('cdn.hotel.ao'));
    assert.ok(signedParsed.searchParams.has('X-Amz-Signature'));
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetStorageProviderCache();
  }
});
