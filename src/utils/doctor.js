import { existsSync } from 'node:fs';
import Database from 'better-sqlite3';
import { loadConfig } from '../config/config.js';
import { getMigrationStatus } from '../database/migrate.js';

const DEFAULT_DB_PATH = 'data/bot.db';
const STATUS_LABELS = Object.freeze({ ok: 'OK', warn: 'WARN', error: 'ERROR' });

function errorMessage(err) {
  return err instanceof Error ? err.message : String(err);
}

function resolveDbPath(env, dbPath) {
  if (typeof dbPath === 'string' && dbPath.trim() !== '') {
    return dbPath.trim();
  }
  const fromEnv = typeof env?.DB_PATH === 'string' ? env.DB_PATH.trim() : '';
  return fromEnv !== '' ? fromEnv : DEFAULT_DB_PATH;
}

function createTimeoutSignal(timeoutMs) {
  return AbortSignal.timeout?.(timeoutMs) ?? undefined;
}

function checkConfig(env) {
  try {
    const config = loadConfig(env);
    return {
      check: { name: 'config', status: 'ok', message: 'yapılandırma geçerli' },
      config,
    };
  } catch (err) {
    return {
      check: {
        name: 'config',
        status: 'error',
        message: `yapılandırma geçersiz: ${errorMessage(err)}`,
      },
      config: null,
    };
  }
}

function integrityOk(db) {
  const rows = db.prepare('PRAGMA integrity_check').all();
  return rows.length === 1 && rows[0]?.integrity_check === 'ok';
}

function closeQuietly(db) {
  if (!db) {
    return;
  }
  try {
    db.close();
  } catch {
    // Kapatma hatası rapor sonucunu değiştirmez.
  }
}

function checkDatabase(target) {
  if (!existsSync(target)) {
    return {
      check: {
        name: 'database',
        status: 'warn',
        message: `veritabanı dosyası bulunamadı: ${target}`,
      },
      db: null,
    };
  }

  let db;
  try {
    db = new Database(target, { readonly: true, fileMustExist: true });
    if (!integrityOk(db)) {
      closeQuietly(db);
      return {
        check: {
          name: 'database',
          status: 'error',
          message: 'veritabanı bütünlük kontrolü başarısız',
        },
        db: null,
      };
    }
    return {
      check: { name: 'database', status: 'ok', message: 'veritabanı bütünlüğü doğrulandı' },
      db,
    };
  } catch (err) {
    closeQuietly(db);
    return {
      check: {
        name: 'database',
        status: 'error',
        message: `veritabanı açılamadı: ${errorMessage(err)}`,
      },
      db: null,
    };
  }
}

function checkMigrations(db) {
  if (!db) {
    return {
      name: 'migrations',
      status: 'warn',
      message: 'veritabanı kullanılamadığı için migration uygulanmamış',
    };
  }
  try {
    const status = getMigrationStatus(db);
    const pending = Array.isArray(status?.pending) ? status.pending : [];
    if (pending.length > 0) {
      return {
        name: 'migrations',
        status: 'warn',
        message: `migration uygulanmamış: ${pending.join(', ')}`,
      };
    }
    const applied = Array.isArray(status?.applied) ? status.applied.length : 0;
    return {
      name: 'migrations',
      status: 'ok',
      message: `${applied}/${status?.total ?? 0} uygulanmış`,
    };
  } catch (err) {
    return {
      name: 'migrations',
      status: 'warn',
      message: `migration uygulanmamış (schema_migrations okunamadı: ${errorMessage(err)})`,
    };
  }
}

async function checkLavalink(config, { fetchImpl, timeoutMs }) {
  if (!config) {
    return { name: 'lavalink', status: 'error', message: 'config geçersiz' };
  }

  const baseUrl = `http://${config.lavalink.host}:${config.lavalink.port}`;
  let versionRes;
  try {
    versionRes = await fetchImpl(`${baseUrl}/version`, {
      headers: { Authorization: config.lavalink.password },
      signal: createTimeoutSignal(timeoutMs),
    });
  } catch {
    return { name: 'lavalink', status: 'warn', message: 'Lavalink erişilemez' };
  }
  if (!versionRes?.ok) {
    return {
      name: 'lavalink',
      status: 'warn',
      message: `Lavalink erişilemez (HTTP ${versionRes?.status ?? 'bilinmiyor'})`,
    };
  }

  let infoRes;
  try {
    infoRes = await fetchImpl(`${baseUrl}/v4/info`, {
      headers: { Authorization: config.lavalink.password },
      signal: createTimeoutSignal(timeoutMs),
    });
  } catch {
    return {
      name: 'lavalink',
      status: 'warn',
      message: 'Lavalink erişilebilir ama /v4/info isteği başarısız oldu',
    };
  }
  if (!infoRes?.ok) {
    return {
      name: 'lavalink',
      status: 'warn',
      message: `Lavalink erişilebilir ama /v4/info kimlik doğrulaması/erişimi başarısız (HTTP ${infoRes?.status ?? 'bilinmiyor'})`,
    };
  }
  return { name: 'lavalink', status: 'ok', message: 'erişilebilir ve yetkili' };
}

export async function runDoctor({
  env = process.env,
  dbPath,
  fetchImpl = fetch,
  now = Date.now,
  timeoutMs = 2000,
} = {}) {
  void now; // imza sözleşmesi; rapor zaman damgası içermez
  const sourceEnv = env ?? {};
  const configOutcome = checkConfig(sourceEnv);
  const checks = [configOutcome.check];

  const databaseOutcome = checkDatabase(resolveDbPath(sourceEnv, dbPath));
  checks.push(databaseOutcome.check);
  try {
    checks.push(checkMigrations(databaseOutcome.db));
  } finally {
    closeQuietly(databaseOutcome.db);
  }

  checks.push(await checkLavalink(configOutcome.config, { fetchImpl, timeoutMs }));

  const hasError = checks.some((check) => check.status === 'error');
  const hasWarn = checks.some((check) => check.status === 'warn');
  const exitCode = hasError ? 1 : hasWarn ? 2 : 0;
  return { checks, exitCode };
}

export function formatReport(result) {
  const checks = Array.isArray(result?.checks) ? result.checks : [];
  const lines = checks.map((check) => {
    const label = STATUS_LABELS[check.status] ?? STATUS_LABELS.error;
    return `[${label}] ${check.name}: ${check.message}`;
  });
  const exitCode = Number.isInteger(result?.exitCode) ? result.exitCode : 0;
  const summary =
    exitCode === 0
      ? 'Sonuç: tüm kontroller başarılı'
      : exitCode === 2
        ? 'Sonuç: uyarılar var'
        : 'Sonuç: hatalar var';
  lines.push(`${summary} (çıkış kodu ${exitCode})`);
  return lines.join('\n');
}
