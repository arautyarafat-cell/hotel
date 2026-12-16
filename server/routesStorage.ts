import type { Express, NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { asyncHandler, hasPermission, HttpError, requireAuth, type AuthRequest } from './auth.ts';
import { logAudit } from './db.ts';
import {
  CATEGORY_VISIBILITY,
  getStorageProvider,
  getVisibilityForCategory,
  isValidStorageCategory,
  LocalStorageProvider,
  parseStorageRef,
  S3StorageProvider,
  sanitizeStorageKey,
  uploadFile,
  type StorageCategory,
} from './storage/index.ts';

function isPublicStorageKey(key: string): boolean {
  const topFolder = key.split('/')[0];
  return isValidStorageCategory(topFolder) && CATEGORY_VISIBILITY[topFolder] === 'public';
}
import { hasServicesOperationsAccess, type AuthUser } from '../src/types/hms.ts';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
});

function runSingleUpload(req: Request, res: Response, next: NextFunction): void {
  upload.single('file')(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'O ficheiro excede o tamanho máximo permitido (10 MB).' });
        return;
      }
      res.status(400).json({ error: `Erro no upload do ficheiro: ${err.message}` });
      return;
    }
    next(err);
  });
}

function canUploadCategory(user: AuthUser, category: StorageCategory): boolean {
  if (user.role === 'Superadministrador') return true;
  switch (category) {
    case 'logos':
    case 'institutional':
      return hasPermission(user, 'settings');
    case 'rooms':
    case 'facilities':
    case 'common-areas':
      return hasPermission(user, 'create') || hasPermission(user, 'edit') || hasPermission(user, 'settings');
    case 'guests':
      return hasPermission(user, 'create') || hasPermission(user, 'edit');
    case 'employees':
      return hasServicesOperationsAccess(user.role) && (hasPermission(user, 'users') || hasPermission(user, 'finance'));
    case 'documents':
      return (
        hasPermission(user, 'create') ||
        hasPermission(user, 'edit') ||
        (hasServicesOperationsAccess(user.role) && (hasPermission(user, 'users') || hasPermission(user, 'finance')))
      );
    case 'avatars':
      return true;
    default:
      return false;
  }
}

function canReadPrivateKey(user: AuthUser, key: string): boolean {
  if (user.role === 'Superadministrador') return true;
  if (user.avatar_url && user.avatar_url.trim() === `storage://private/${key}`) {
    return true;
  }
  const topFolder = key.split('/')[0];
  if (topFolder === 'avatars') {
    return true;
  }
  if (topFolder === 'employees') {
    return hasServicesOperationsAccess(user.role);
  }
  if (topFolder === 'documents') {
    return (
      hasPermission(user, 'view') ||
      hasPermission(user, 'create') ||
      hasPermission(user, 'edit') ||
      hasServicesOperationsAccess(user.role)
    );
  }
  if (topFolder === 'guests') {
    return hasPermission(user, 'view');
  }
  return hasServicesOperationsAccess(user.role);
}

export function registerStorageRoutes(app: Express): void {
  // Upload image/document to public or private storage bucket
  app.post(
    '/api/storage/upload',
    requireAuth,
    runSingleUpload,
    asyncHandler(async (req: AuthRequest, res) => {
      const user = req.authUser!;
      const rawCategory = typeof req.body?.category === 'string' ? req.body.category.trim() : '';
      if (!isValidStorageCategory(rawCategory)) {
        res.status(400).json({ error: 'Categoria de armazenamento inválida ou não especificada.' });
        return;
      }
      if (!canUploadCategory(user, rawCategory)) {
        res.status(403).json({
          error: `Acesso negado: o seu perfil (${user.role}) não tem permissão para carregar ficheiros em "${rawCategory}".`,
        });
        return;
      }
      if (!req.file || !req.file.buffer || req.file.buffer.length === 0) {
        res.status(400).json({ error: 'Nenhum ficheiro foi enviado.' });
        return;
      }

      let result;
      try {
        result = await uploadFile({
          buffer: req.file.buffer,
          mimeType: req.file.mimetype,
          originalName: req.file.originalname,
          category: rawCategory,
          visibility: getVisibilityForCategory(rawCategory),
          metadata: {
            uploaded_by: String(user.id),
            category: rawCategory,
          },
        });
      } catch (err) {
        throw new HttpError(400, err instanceof Error ? err.message : 'Ficheiro inválido para armazenamento.');
      }

      await logAudit(
        user,
        'Upload Ficheiro',
        'Armazenamento',
        result.key,
        `${rawCategory} (${result.visibility}) · ${Math.round(result.sizeBytes / 1024)} KB`,
      );

      res.status(201).json({
        ok: true,
        key: result.key,
        visibility: result.visibility,
        bucket: result.bucket,
        ref: result.ref,
        url: result.url,
        contentType: result.contentType,
        sizeBytes: result.sizeBytes,
      });
    }),
  );

  // Generate a temporary signed URL for a single private asset
  app.get(
    '/api/storage/signed-url',
    requireAuth,
    asyncHandler(async (req: AuthRequest, res) => {
      const user = req.authUser!;
      const rawRef = typeof req.query.ref === 'string' ? req.query.ref.trim() : '';
      const parsed = parseStorageRef(rawRef);
      if (!parsed) {
        res.status(400).json({ error: 'Referência de ficheiro inválida.' });
        return;
      }
      if (parsed.visibility === 'private' && !canReadPrivateKey(user, parsed.key)) {
        res.status(403).json({ error: 'Sem permissão para aceder a este ficheiro privado.' });
        return;
      }

      const ttl = 900;
      const provider = getStorageProvider();
      const url =
        parsed.visibility === 'public'
          ? await provider.getFileUrl('public', parsed.key)
          : await provider.getSignedUrl('private', parsed.key, ttl);

      res.json({ url, expiresInSeconds: ttl });
    }),
  );

  // Batch generate temporary signed URLs for private assets (max 50 per call)
  app.post(
    '/api/storage/signed-urls',
    requireAuth,
    asyncHandler(async (req: AuthRequest, res) => {
      const user = req.authUser!;
      const rawRefs: unknown[] = Array.isArray(req.body?.refs) ? (req.body.refs as unknown[]) : [];
      const uniqueRefs: string[] = Array.from(
        new Set(
          rawRefs
            .filter((r): r is string => typeof r === 'string' && r.trim().length > 0)
            .map((r) => r.trim()),
        ),
      ).slice(0, 50);

      const ttl = 900;
      const provider = getStorageProvider();
      const urls: Record<string, string> = {};

      await Promise.all(
        uniqueRefs.map(async (ref) => {
          const parsed = parseStorageRef(ref);
          if (!parsed) return;
          if (parsed.visibility === 'private' && !canReadPrivateKey(user, parsed.key)) {
            return;
          }
          urls[ref] =
            parsed.visibility === 'public'
              ? await provider.getFileUrl('public', parsed.key)
              : await provider.getSignedUrl('private', parsed.key, ttl);
        }),
      );

      res.json({ urls, expiresInSeconds: ttl });
    }),
  );

  // Delete a managed storage file
  app.delete(
    '/api/storage/file',
    requireAuth,
    asyncHandler(async (req: AuthRequest, res) => {
      const user = req.authUser!;
      if (!hasPermission(user, 'edit') && !hasPermission(user, 'delete')) {
        res.status(403).json({ error: 'Sem permissão para eliminar ficheiros.' });
        return;
      }
      const rawRef = typeof req.body?.ref === 'string' ? req.body.ref.trim() : '';
      const parsed = parseStorageRef(rawRef);
      if (!parsed) {
        res.status(400).json({ error: 'Referência de ficheiro inválida.' });
        return;
      }
      if (parsed.visibility === 'private' && !canReadPrivateKey(user, parsed.key)) {
        res.status(403).json({ error: 'Sem permissão para eliminar este ficheiro.' });
        return;
      }
      await getStorageProvider().deleteFile(parsed.visibility, parsed.key);
      await logAudit(user, 'Eliminar Ficheiro', 'Armazenamento', parsed.key, `${parsed.visibility}`);
      res.json({ ok: true });
    }),
  );

  // Local provider: serve public files
  app.get(
    '/storage/public/*',
    asyncHandler(async (req, res) => {
      const provider = getStorageProvider();
      if (!(provider instanceof LocalStorageProvider)) {
        res.status(404).end();
        return;
      }
      const rawKey = (req.params as Record<string, string>)[0] || '';
      let key: string;
      try {
        key = sanitizeStorageKey(rawKey);
      } catch {
        res.status(400).json({ error: 'Caminho inválido.' });
        return;
      }
      if (!isPublicStorageKey(key)) {
        res.status(403).json({ error: 'Acesso negado a recurso privado.' });
        return;
      }
      const file = await provider.readFileBuffer('public', key);
      if (!file) {
        res.status(404).end();
        return;
      }
      res.setHeader('Content-Type', file.contentType);
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.send(file.buffer);
    }),
  );

  // Local provider: serve private files only with valid HMAC-signed temporary URL
  app.get(
    '/api/storage/local-signed',
    asyncHandler(async (req, res) => {
      const provider = getStorageProvider();
      if (!(provider instanceof LocalStorageProvider)) {
        res.status(404).json({ error: 'Driver de armazenamento local não ativo.' });
        return;
      }
      const visibility = req.query.v === 'public' ? 'public' : req.query.v === 'private' ? 'private' : null;
      const rawKey = typeof req.query.key === 'string' ? req.query.key : '';
      const expires = Number(req.query.expires);
      const sig = typeof req.query.sig === 'string' ? req.query.sig : '';

      if (!visibility || !rawKey || !sig || !provider.verifySignedToken(visibility, rawKey, expires, sig)) {
        res.status(403).json({ error: 'URL assinado inválido ou expirado.' });
        return;
      }

      const file = await provider.readFileBuffer(visibility, rawKey);
      if (!file) {
        res.status(404).json({ error: 'Ficheiro não encontrado.' });
        return;
      }
      res.setHeader('Content-Type', file.contentType);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(file.buffer);
    }),
  );

  // S3/R2 fallback proxy for public files if R2_PUBLIC_URL is not configured yet
  app.get(
    '/api/storage/public/*',
    asyncHandler(async (req, res) => {
      const provider = getStorageProvider();
      const rawKey = (req.params as Record<string, string>)[0] || '';
      let key: string;
      try {
        key = sanitizeStorageKey(rawKey);
      } catch {
        res.status(400).json({ error: 'Caminho inválido.' });
        return;
      }
      if (!isPublicStorageKey(key)) {
        res.status(403).json({ error: 'Acesso negado a recurso privado.' });
        return;
      }

      if (provider instanceof S3StorageProvider) {
        const obj = await provider.getPublicObjectBuffer(key);
        if (!obj) {
          res.status(404).end();
          return;
        }
        res.setHeader('Content-Type', obj.contentType);
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        res.send(Buffer.from(obj.body));
        return;
      }

      if (provider instanceof LocalStorageProvider) {
        const file = await provider.readFileBuffer('public', key);
        if (!file) {
          res.status(404).end();
          return;
        }
        res.setHeader('Content-Type', file.contentType);
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        res.send(file.buffer);
        return;
      }

      res.status(404).end();
    }),
  );
}
