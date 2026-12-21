import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');
const MIGRATION_FILE_PATTERN = /^(\d+)[_-](.+)\.sql$/;

function listMigrationFiles() {
  return readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && MIGRATION_FILE_PATTERN.test(entry.name))
    .map((entry) => {
      const match = MIGRATION_FILE_PATTERN.exec(entry.name);
      return {
        version: Number(match[1]),
        name: match[2],
        file: entry.name,
        filePath: path.join(MIGRATIONS_DIR, entry.name),
      };
    })
    .sort((a, b) => a.version - b.version || a.file.localeCompare(b.file));
}

function ensureSchemaMigrationsTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
)`);
}

function getAppliedVersions(db) {
  return new Set(
    db
      .prepare('SELECT version FROM schema_migrations')
      .all()
      .map((row) => row.version),
  );
}

export function migrate(db) {
  ensureSchemaMigrationsTable(db);
  const files = listMigrationFiles();
  const applied = getAppliedVersions(db);
  const appliedNow = [];
  for (const file of files) {
    if (applied.has(file.version)) {
      continue;
    }
    const sql = readFileSync(file.filePath, 'utf8');
    const applyOne = db.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        file.version,
        file.name,
        new Date().toISOString(),
      );
    });
    applyOne();
    applied.add(file.version);
    appliedNow.push(file.version);
  }
  return { appliedNow, applied: applied.size, total: files.length };
}

export function getMigrationStatus(db) {
  const files = listMigrationFiles();
  const hasTable = Boolean(
    db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")
      .get(),
  );
  const applied = hasTable ? getAppliedVersions(db) : new Set();
  const appliedFiles = files.filter((file) => applied.has(file.version)).map((file) => file.file);
  const pendingFiles = files.filter((file) => !applied.has(file.version)).map((file) => file.file);
  return { applied: appliedFiles, total: files.length, pending: pendingFiles };
}
