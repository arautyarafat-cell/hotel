import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { closeDatabase, db, runMigrations } from './db.ts';

async function main() {
  const showStatus = process.argv.includes('--status');

  if (showStatus) {
    await db.run(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        checksum TEXT NOT NULL,
        applied_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      );
    `);
    const migrationsDir = path.resolve(process.cwd(), 'migrations');
    const files = fs.existsSync(migrationsDir)
      ? fs
          .readdirSync(migrationsDir)
          .filter((f) => f.endsWith('.sql'))
          .sort((a, b) => a.localeCompare(b))
      : [];
    const applied = await db.all<{ version: string; applied_at: string }>(
      `SELECT version, applied_at FROM schema_migrations ORDER BY version ASC`,
    );
    const appliedMap = new Map(applied.map((r) => [r.version, r.applied_at]));
    console.log('Estado das migrations PostgreSQL:');
    for (const f of files) {
      const at = appliedMap.get(f);
      console.log(at ? `  [APLICADA]  ${f} (${at})` : `  [PENDENTE]  ${f}`);
    }
    return;
  }

  const { applied, skipped } = await runMigrations();
  console.log(`Migrations concluídas. Aplicadas: ${applied.length}, Já existentes: ${skipped.length}.`);
  if (applied.length > 0) {
    console.log('Novas migrations:', applied.join(', '));
  }
}

main()
  .catch((err) => {
    console.error('Erro ao executar migrations:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
