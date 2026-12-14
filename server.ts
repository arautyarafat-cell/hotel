import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { asyncHandler } from './server/auth.ts';
import { closeDatabase, createBackupSnapshot, db, initializeSchema, seedInitialHotelData } from './server/db.ts';
import { registerCoreRoutes } from './server/routes.ts';
import { registerOperationsRoutes } from './server/routesOperations.ts';
import { registerRegistrationRoutes } from './server/routesRegistration.ts';

if (process.argv.includes('--prod')) {
  process.env.NODE_ENV = 'production';
}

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

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  app.use(express.json({ limit: '15mb' }));

  // Basic security headers for online deployment
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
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
        res.status(503).json({
          ok: false,
          status: 'error',
          database: 'postgresql',
          error: err instanceof Error ? err.message : 'Database unavailable',
        });
      }
    }),
  );

  // Register modular REST API routes
  registerCoreRoutes(app);
  registerOperationsRoutes(app);
  registerRegistrationRoutes(app);

  // Unknown API routes return clean JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Endpoint de API não encontrado.' });
  });

  // Global API error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Erro no servidor HMS:', err);
    const message = err instanceof Error ? err.message : 'Erro interno do servidor.';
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

  const distDir = path.resolve(process.cwd(), 'dist');
  const hasDist = fs.existsSync(distDir);
  const isProd = process.env.NODE_ENV === 'production' && hasDist;

  if (process.env.NODE_ENV === 'production' && !hasDist) {
    console.warn('[Aurelia HMS] AVISO: NODE_ENV=production mas a pasta dist/ não existe. Execute "npm run build" primeiro.');
  }

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`Aurelia HMS ativo em http://0.0.0.0:${port} (${isProd ? 'produção' : 'desenvolvimento'})`);
  });

  const shutdown = (signal: string) => {
    console.log(`[Aurelia HMS] Sinal ${signal} recebido. A encerrar servidor e fechar pool PostgreSQL...`);
    clearInterval(backupInterval);
    server.close(() => {
      void closeDatabase().finally(() => process.exit(0));
    });
    setTimeout(() => {
      void closeDatabase().finally(() => process.exit(1));
    }, 5000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch((err) => {
  console.error('Falha ao iniciar o servidor:', err instanceof Error ? err.message : err);
  process.exit(1);
});
