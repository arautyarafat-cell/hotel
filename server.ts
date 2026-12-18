import 'dotenv/config';
import compression from 'compression';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { asyncHandler, HttpError } from './server/auth.ts';
import { closeDatabase, createBackupSnapshot, db, initializeSchema, seedInitialHotelData } from './server/db.ts';
import { registerCoreRoutes } from './server/routes.ts';
import { registerOperationsRoutes } from './server/routesOperations.ts';
import { registerPublicRoutes } from './server/routesPublic.ts';
import { registerRegistrationRoutes } from './server/routesRegistration.ts';
import { registerStorageRoutes } from './server/routesStorage.ts';

if (process.argv.includes('--prod')) {
  process.env.NODE_ENV = 'production';
}

process.on('unhandledRejection', (reason) => {
  console.error(
    `[Aurelia HMS] UNHANDLED REJECTION (${new Date().toISOString()}):`,
    reason instanceof Error ? reason.stack || reason.message : reason,
  );
});

let activeShutdown: ((signal: string, exitCode?: number) => void) | null = null;

process.on('uncaughtException', (err) => {
  console.error(
    `[Aurelia HMS] UNCAUGHT EXCEPTION (${new Date().toISOString()}):`,
    err.stack || err.message,
  );
  if (activeShutdown) {
    activeShutdown('UNCAUGHT_EXCEPTION', 1);
  } else {
    void closeDatabase().finally(() => process.exit(1));
  }
});

function createAuthRateLimiter(maxRequests = 25, windowMs = 15 * 60 * 1000) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits.entries()) {
      if (entry.resetAt <= now) hits.delete(key);
    }
  }, windowMs);
  cleanup.unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const current = hits.get(key);
    if (!current || current.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    if (current.count >= maxRequests) {
      res.status(429).json({
        error: 'Demasiadas tentativas de autenticação. Aguarde alguns minutos e tente novamente.',
      });
      return;
    }
    current.count += 1;
    next();
  };
}

async function startServer() {
  await initializeSchema();
  await seedInitialHotelData();

  const distDir = path.resolve(process.cwd(), 'dist');
  const hasDist = fs.existsSync(distDir);
  const isProdEnv = process.env.NODE_ENV === 'production';
  const isProd = isProdEnv && hasDist;

  if (isProdEnv && !hasDist) {
    console.warn('[Aurelia HMS] AVISO: NODE_ENV=production mas a pasta dist/ não existe. Execute "npm run build" primeiro.');
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(compression());
  app.use(express.json({ limit: '15mb' }));

  // Security headers for online deployment
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    const proto = req.headers['x-forwarded-proto'];
    const isHttps = req.secure || (typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https');
    if (isHttps) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    if (isProd) {
      res.setHeader(
        'Content-Security-Policy',
        [
          "default-src 'self'",
          "script-src 'self'",
          "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
          "font-src 'self' https://fonts.gstatic.com data:",
          "img-src 'self' data: blob: https:",
          "connect-src 'self'",
          "frame-src 'self' data: blob:",
          "object-src 'self' data: blob:",
          "base-uri 'self'",
          "form-action 'self'",
          "frame-ancestors 'self'",
        ].join('; '),
      );
    }
    next();
  });

  const authRateLimiter = createAuthRateLimiter();
  app.use('/api/auth/login', authRateLimiter);
  app.use('/api/auth/setup', authRateLimiter);
  app.use('/api/auth/recover-request', authRateLimiter);
  app.use('/api/auth/recover-reset', authRateLimiter);

  // Healthcheck endpoint for uptime monitors and PaaS probes
  app.get(
    '/api/health',
    asyncHandler(async (_req, res) => {
      try {
        await db.get('SELECT 1 as ok');
        res.json({
          ok: true,
          status: 'up',
          database: 'postgresql',
          env: process.env.NODE_ENV || 'development',
          timestamp: new Date().toISOString(),
        });
      } catch (err) {
        console.error('[Aurelia HMS] Falha no healthcheck:', err);
        res.status(503).json({
          ok: false,
          status: 'error',
          database: 'postgresql',
          error: isProdEnv ? 'Database unavailable' : err instanceof Error ? err.message : 'Database unavailable',
        });
      }
    }),
  );

  // Register modular REST API routes
  registerPublicRoutes(app);
  registerCoreRoutes(app);
  registerOperationsRoutes(app);
  registerRegistrationRoutes(app);
  registerStorageRoutes(app);

  // Unknown API routes return clean JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Endpoint de API não encontrado.' });
  });

  // Global API error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }

    const anyErr = err as { type?: string; status?: number; code?: string; message?: string };
    if (anyErr?.type === 'entity.too.large' || anyErr?.status === 413) {
      res.status(413).json({ error: 'O pedido excede o tamanho máximo permitido (15 MB).' });
      return;
    }
    if (anyErr?.type === 'entity.parse.failed' || (err instanceof SyntaxError && anyErr?.status === 400)) {
      res.status(400).json({ error: 'Formato JSON inválido no corpo do pedido.' });
      return;
    }
    if (anyErr?.code === '23505') {
      res.status(409).json({ error: 'Registo duplicado: já existe um item com este identificador.' });
      return;
    }
    if (anyErr?.code === '23503') {
      res.status(400).json({ error: 'Referência inválida ou registo associado inexistente.' });
      return;
    }

    console.error('Erro no servidor HMS:', err);
    const message =
      isProdEnv ? 'Erro interno do servidor.' : err instanceof Error ? err.message : 'Erro interno do servidor.';
    res.status(500).json({ error: message });
  });

  // Automated periodic backup scheduler
  const backupInterval = setInterval(async () => {
    try {
      const settings = await db.get<{ auto_backup_hours: number }>(
        `SELECT auto_backup_hours FROM hotel_settings WHERE id = 1`,
      );
      const hours = settings?.auto_backup_hours || 24;
      const last = await db.get<{ created_at: string }>(`SELECT created_at FROM backups ORDER BY id DESC LIMIT 1`);
      const lastMs = last ? new Date(last.created_at).getTime() : 0;
      if (Date.now() - lastMs >= hours * 3600000) {
        await createBackupSnapshot('Automático', 'Sistema');
        await db.run(
          `DELETE FROM backups WHERE id NOT IN (SELECT id FROM backups ORDER BY id DESC LIMIT 30)`,
        );
      }
    } catch (e) {
      console.error('Erro no backup automático:', e);
    }
  }, 15 * 60 * 1000);
  backupInterval.unref();

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use('/assets', express.static(path.join(distDir, 'assets'), { maxAge: '1y', immutable: true }));
    app.use(express.static(distDir, { maxAge: '1h', index: false }));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  const server = app.listen(port, '0.0.0.0', () => {
    const rssMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
    console.log(
      `Aurelia HMS ativo em http://0.0.0.0:${port} (${isProd ? 'produção' : 'desenvolvimento'}, pid=${process.pid}, rss=${rssMb}MB)`,
    );
  });
  server.on('error', (err) => {
    console.error(`[Aurelia HMS] Erro no servidor HTTP (${new Date().toISOString()}):`, err.stack || err.message);
  });
  // Keep-alive timeout must exceed Render's reverse-proxy idle timeout (~60s) to prevent intermittent 502s
  server.keepAliveTimeout = 120_000;
  server.headersTimeout = 125_000;

  let isShuttingDown = false;
  const shutdown = (signal: string, exitCode = 0) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`[Aurelia HMS] Sinal ${signal} recebido. A encerrar servidor e fechar pool PostgreSQL...`);
    clearInterval(backupInterval);
    server.close(() => {
      void closeDatabase().finally(() => process.exit(exitCode));
    });
    setTimeout(() => {
      void closeDatabase().finally(() => process.exit(1));
    }, 5000).unref();
  };
  activeShutdown = shutdown;

  process.on('SIGINT', () => shutdown('SIGINT', 0));
  process.on('SIGTERM', () => shutdown('SIGTERM', 0));
}

startServer().catch((err) => {
  console.error(
    `[Aurelia HMS] Falha ao iniciar o servidor (${new Date().toISOString()}):`,
    err instanceof Error ? err.stack || err.message : err,
  );
  void closeDatabase().finally(() => process.exit(1));
});
