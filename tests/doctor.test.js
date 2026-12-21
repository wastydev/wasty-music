import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openDatabase } from '../src/database/db.js';
import { migrate } from '../src/database/migrate.js';
import { formatReport, runDoctor } from '../src/utils/doctor.js';

const VALID_ENV = {
  DISCORD_TOKEN: 'test-discord-token',
  CLIENT_ID: '123456789012345678',
  LAVALINK_PASSWORD: 'test-lavalink-password',
  LAVALINK_HOST: '127.0.0.1',
  LAVALINK_PORT: '2333',
};

function makeTempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'music-doctor-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function createMigratedDb(t) {
  const dir = makeTempDir(t);
  const dbPath = path.join(dir, 'bot.db');
  const db = openDatabase(dbPath);
  try {
    migrate(db);
  } finally {
    db.close();
  }
  return dbPath;
}

function makeEnv(dbPath, overrides = {}) {
  return { ...VALID_ENV, DB_PATH: dbPath, ...overrides };
}

function createFakeFetch(routes = {}) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    const pathname = new URL(url).pathname;
    const handler = routes[pathname];
    if (typeof handler === 'function') {
      return handler(url, options);
    }
    const status = handler ?? 200;
    return { ok: status >= 200 && status < 300, status };
  };
  return { fetchImpl, calls };
}

function byName(result) {
  return new Map(result.checks.map((check) => [check.name, check]));
}

test('runDoctor: geçerli env + migrationlı DB + erişilebilir Lavalink tüm checkleri ok, exitCode 0', async (t) => {
  const dbPath = createMigratedDb(t);
  const env = makeEnv(dbPath);
  const { fetchImpl, calls } = createFakeFetch({ '/version': 200, '/v4/info': 200 });

  const result = await runDoctor({ env, fetchImpl });

  assert.equal(result.exitCode, 0);
  assert.deepEqual(
    result.checks.map((check) => check.name),
    ['config', 'database', 'migrations', 'lavalink'],
  );
  for (const check of result.checks) {
    assert.equal(check.status, 'ok', `${check.name}: ${check.message}`);
    assert.equal(typeof check.message, 'string');
    assert.ok(check.message.length > 0);
  }

  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'http://127.0.0.1:2333/version');
  assert.equal(calls[0].options.headers.Authorization, env.LAVALINK_PASSWORD);
  assert.equal(calls[1].url, 'http://127.0.0.1:2333/v4/info');
  assert.equal(calls[1].options.headers.Authorization, env.LAVALINK_PASSWORD);
  for (const call of calls) {
    assert.ok(call.options.signal, 'signal tanımlı olmalı');
    assert.ok(call.options.signal instanceof AbortSignal);
    assert.equal(call.options.signal.aborted, false);
    assert.equal(typeof call.options.signal.addEventListener, 'function');
  }

  const report = formatReport(result);
  const lines = report.split('\n');
  assert.equal(lines.length, result.checks.length + 1);
  for (const [index, check] of result.checks.entries()) {
    assert.ok(lines[index].startsWith(`[OK] ${check.name}: `));
  }
  assert.match(lines.at(-1), /Sonuç:/);
  assert.ok(!report.includes(env.LAVALINK_PASSWORD));
});

test('runDoctor: geçersiz token config error + exitCode 1, fetch çağrılmaz', async (t) => {
  const dbPath = createMigratedDb(t);
  const env = makeEnv(dbPath, { DISCORD_TOKEN: 'example' });
  const { fetchImpl, calls } = createFakeFetch({ '/version': 200, '/v4/info': 200 });

  const result = await runDoctor({ env, fetchImpl });

  const checks = byName(result);
  assert.equal(checks.get('config').status, 'error');
  assert.equal(checks.get('lavalink').status, 'error');
  assert.equal(result.exitCode, 1);
  assert.equal(calls.length, 0);
  assert.ok(!formatReport(result).includes(env.DISCORD_TOKEN));
});

test('runDoctor: DB yok ve Lavalink erişilemezse warn ile exitCode 2', async (t) => {
  const dir = makeTempDir(t);
  const env = makeEnv(path.join(dir, 'missing.db'));
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    throw new Error('ECONNREFUSED');
  };

  const result = await runDoctor({ env, fetchImpl });

  const checks = byName(result);
  assert.equal(checks.get('config').status, 'ok');
  assert.equal(checks.get('database').status, 'warn');
  assert.equal(checks.get('migrations').status, 'warn');
  assert.equal(checks.get('lavalink').status, 'warn');
  assert.match(checks.get('lavalink').message, /erişilemez/);
  assert.equal(result.exitCode, 2);
  assert.equal(calls.length, 1);
});

test('runDoctor: bozuk DB database error ve exitCode 1', async (t) => {
  const dir = makeTempDir(t);
  const dbPath = path.join(dir, 'corrupt.db');
  writeFileSync(dbPath, 'not a database');
  const env = makeEnv(dbPath);
  const { fetchImpl } = createFakeFetch({ '/version': 200, '/v4/info': 200 });

  const result = await runDoctor({ env, fetchImpl });

  const checks = byName(result);
  assert.equal(checks.get('database').status, 'error');
  assert.equal(result.exitCode, 1);
});

test('runDoctor: boş SQLite DB (schema_migrations yok) migrations warn', async (t) => {
  const dir = makeTempDir(t);
  const dbPath = path.join(dir, 'empty.db');
  const db = openDatabase(dbPath);
  db.close();
  const env = makeEnv(dbPath);
  const { fetchImpl } = createFakeFetch({ '/version': 200, '/v4/info': 200 });

  const result = await runDoctor({ env, fetchImpl });

  const checks = byName(result);
  assert.equal(checks.get('config').status, 'ok');
  assert.equal(checks.get('database').status, 'ok');
  assert.equal(checks.get('migrations').status, 'warn');
  assert.match(checks.get('migrations').message, /migration uygulanmamış/);
  assert.equal(checks.get('lavalink').status, 'ok');
  assert.equal(result.exitCode, 2);
});

test('runDoctor: /version HTTP 503 ise lavalink warn ve exitCode 2', async (t) => {
  const dbPath = createMigratedDb(t);
  const env = makeEnv(dbPath);
  const { fetchImpl, calls } = createFakeFetch({ '/version': 503, '/v4/info': 200 });

  const result = await runDoctor({ env, fetchImpl });

  const lavalink = byName(result).get('lavalink');
  assert.equal(lavalink.status, 'warn');
  assert.match(lavalink.message, /erişilemez/);
  assert.match(lavalink.message, /503/);
  assert.equal(result.exitCode, 2);
  assert.equal(calls.length, 1);
});

test('runDoctor: /version 200 + /v4/info HTTP 401 ise lavalink warn, şifre mesaja sızmaz', async (t) => {
  const dbPath = createMigratedDb(t);
  const env = makeEnv(dbPath);
  const { fetchImpl, calls } = createFakeFetch({ '/version': 200, '/v4/info': 401 });

  const result = await runDoctor({ env, fetchImpl });

  const lavalink = byName(result).get('lavalink');
  assert.equal(lavalink.status, 'warn');
  assert.match(lavalink.message, /HTTP 401/);
  assert.equal(result.exitCode, 2);
  assert.equal(calls.length, 2);
  assert.ok(!lavalink.message.includes(env.LAVALINK_PASSWORD));
  assert.ok(!formatReport(result).includes(env.LAVALINK_PASSWORD));
});

test('formatReport: warn/error etiketleri ve sonuç satırı üretir', () => {
  const report = formatReport({
    checks: [
      { name: 'config', status: 'ok', message: 'iyi' },
      { name: 'database', status: 'warn', message: 'uyarı' },
      { name: 'lavalink', status: 'error', message: 'hata' },
    ],
    exitCode: 1,
  });
  const lines = report.split('\n');
  assert.equal(lines[0], '[OK] config: iyi');
  assert.equal(lines[1], '[WARN] database: uyarı');
  assert.equal(lines[2], '[ERROR] lavalink: hata');
  assert.match(lines[3], /Sonuç:.*1/);
});

test('scripts/doctor.js: CLI guard ve rapor akışı statik kontrol', () => {
  const script = readFileSync(new URL('../scripts/doctor.js', import.meta.url), 'utf8');
  assert.ok(script.includes("import 'dotenv/config';"));
  assert.ok(script.includes('import.meta.url === pathToFileURL(process.argv[1]).href'));
  assert.ok(script.includes('pathToFileURL'));
  assert.ok(script.includes('runDoctor()'));
  assert.ok(script.includes('formatReport(result)'));
  assert.ok(script.includes('process.exitCode = result.exitCode'));
});

test('package.json: 1.0.0 sürümü, doctor ve backup scriptleri tanımlı', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.version, '1.0.0');
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.scripts.doctor, 'node scripts/doctor.js');
  assert.equal(pkg.scripts.backup, 'node scripts/backup-db.js');
});
