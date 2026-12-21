import test from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { openDatabase } from '../src/database/db.js';
import { migrate } from '../src/database/migrate.js';
import { createBackup, verifyBackupFile } from '../src/utils/backup.js';

function makeTempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'music-backup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function createSourceDb(dir) {
  const db = openDatabase(path.join(dir, 'source.db'));
  migrate(db);
  db.prepare(
    'INSERT INTO guild_settings (guild_id, dj_role_id, stay_247, stay_channel_id, default_volume, max_bitrate, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run('guild-1', null, 0, null, 80, 1, 1);
  return db;
}

function assertIntegrityOk(file) {
  const check = new Database(file, { readonly: true, fileMustExist: true });
  try {
    assert.deepEqual(check.prepare('PRAGMA integrity_check').all(), [{ integrity_check: 'ok' }]);
  } finally {
    check.close();
  }
}

test('createBackup: WAL açıkken UTC adlı yedek üretir, veri ve bütünlük korunur', (t) => {
  const dir = makeTempDir(t);
  const db = createSourceDb(dir);
  try {
    assert.equal(db.pragma('journal_mode', { simple: true }), 'wal');
    const backupDir = path.join(dir, 'backups');
    const result = createBackup({ db, backupDir, now: new Date('2026-12-17T10:00:00.123Z') });

    assert.equal(path.basename(result.file), 'bot-20261217-100000-123.db');
    assert.equal(result.file, path.join(backupDir, 'bot-20261217-100000-123.db'));
    assert.deepEqual(result, {
      file: path.join(backupDir, 'bot-20261217-100000-123.db'),
      removed: [],
      failed: [],
    });
    assert.equal(verifyBackupFile(result.file), true);
    assertIntegrityOk(result.file);

    const copy = new Database(result.file, { readonly: true, fileMustExist: true });
    try {
      const row = copy
        .prepare('SELECT default_volume, max_bitrate FROM guild_settings WHERE guild_id = ?')
        .get('guild-1');
      assert.deepEqual({ ...row }, { default_volume: 80, max_bitrate: 1 });
    } finally {
      copy.close();
    }
  } finally {
    db.close();
  }
});

test('createBackup: tek tırnak içeren klasör yolunda da yedek oluşturur', (t) => {
  const dir = makeTempDir(t);
  const db = createSourceDb(dir);
  try {
    const backupDir = path.join(dir, "o'brien backups");
    const result = createBackup({ db, backupDir, now: new Date('2026-12-17T10:00:00.123Z') });
    assert.equal(path.basename(result.file), 'bot-20261217-100000-123.db');
    assert.equal(verifyBackupFile(result.file), true);
  } finally {
    db.close();
  }
});

test('createBackup: varsayılan keep=7 eski .db dosyalarını temizler, .txt ve dizinlere dokunmaz', (t) => {
  const dir = makeTempDir(t);
  const db = createSourceDb(dir);
  try {
    const backupDir = path.join(dir, 'backups');
    const first = createBackup({ db, backupDir, now: new Date('2026-12-17T10:00:00.000Z') });
    assert.equal(path.basename(first.file), 'bot-20261217-100000-000.db');

    // dummy-9 en yeni, dummy-1 en eski dummy dosyası.
    for (let i = 1; i <= 9; i += 1) {
      const file = path.join(backupDir, `dummy-${i}.db`);
      writeFileSync(file, 'dummy');
      const stamp = new Date(Date.UTC(2020, 0, 1, 0, 0, i));
      utimesSync(file, stamp, stamp);
    }
    writeFileSync(path.join(backupDir, 'notes.txt'), 'keep me');
    mkdirSync(path.join(backupDir, 'folder.db'));

    const second = createBackup({ db, backupDir, now: new Date('2026-12-17T10:00:00.123Z') });
    assert.equal(path.basename(second.file), 'bot-20261217-100000-123.db');
    assert.deepEqual(second.removed, ['dummy-4.db', 'dummy-3.db', 'dummy-2.db', 'dummy-1.db']);
    assert.deepEqual(second.failed, []);

    const dbFiles = readdirSync(backupDir).filter(
      (name) => name.endsWith('.db') && statSync(path.join(backupDir, name)).isFile(),
    );
    assert.equal(dbFiles.length, 7);
    assert.ok(dbFiles.includes('bot-20261217-100000-000.db'));
    assert.ok(dbFiles.includes('bot-20261217-100000-123.db'));
    for (let i = 5; i <= 9; i += 1) {
      assert.ok(dbFiles.includes(`dummy-${i}.db`));
    }
    for (let i = 1; i <= 4; i += 1) {
      assert.equal(existsSync(path.join(backupDir, `dummy-${i}.db`)), false);
    }
    assert.equal(existsSync(path.join(backupDir, 'notes.txt')), true);
    assert.equal(statSync(path.join(backupDir, 'folder.db')).isDirectory(), true);
    assert.equal(verifyBackupFile(second.file), true);
  } finally {
    db.close();
  }
});

test('createBackup: eşit mtime dosyalarda sıralama deterministik, keep toplam dosya sayısıdır', (t) => {
  const dir = makeTempDir(t);
  const db = createSourceDb(dir);
  try {
    const backupDir = path.join(dir, 'backups');
    mkdirSync(backupDir, { recursive: true });
    const stamp = new Date(Date.UTC(2020, 0, 1));
    for (const name of ['tie-a.db', 'tie-b.db', 'tie-c.db']) {
      const file = path.join(backupDir, name);
      writeFileSync(file, 'dummy');
      utimesSync(file, stamp, stamp);
    }

    const result = createBackup({
      db,
      backupDir,
      now: new Date('2026-12-17T10:00:00.123Z'),
      keep: 2,
    });
    assert.equal(path.basename(result.file), 'bot-20261217-100000-123.db');
    assert.deepEqual(result.removed, ['tie-b.db', 'tie-a.db']);
    assert.deepEqual(result.failed, []);

    const remaining = readdirSync(backupDir)
      .filter((name) => name.endsWith('.db'))
      .sort();
    assert.deepEqual(remaining, ['bot-20261217-100000-123.db', 'tie-c.db']);
  } finally {
    db.close();
  }
});

test('createBackup: eski dosyalar silinemezse failed listelenir, dosyalar diskte kalır', (t) => {
  const dir = makeTempDir(t);
  const db = createSourceDb(dir);
  try {
    const backupDir = path.join(dir, 'backups');
    mkdirSync(backupDir, { recursive: true });
    const older = path.join(backupDir, 'dummy-1.db');
    const newer = path.join(backupDir, 'dummy-2.db');
    writeFileSync(older, 'dummy');
    writeFileSync(newer, 'dummy');
    const oldStamp = new Date(Date.UTC(2020, 0, 1, 0, 0, 1));
    const newStamp = new Date(Date.UTC(2020, 0, 1, 0, 0, 2));
    utimesSync(older, oldStamp, oldStamp);
    utimesSync(newer, newStamp, newStamp);

    const result = createBackup({
      db,
      backupDir,
      now: new Date('2026-12-17T10:00:00.123Z'),
      keep: 1,
      removeFile: () => {
        throw new Error('locked');
      },
    });

    assert.deepEqual(result.removed, []);
    assert.deepEqual(result.failed, ['dummy-2.db', 'dummy-1.db']);
    assert.equal(existsSync(result.file), true);
    assert.equal(existsSync(older), true);
    assert.equal(existsSync(newer), true);
    assert.equal(verifyBackupFile(result.file), true);
  } finally {
    db.close();
  }
});

test('createBackup: doğrulama başarısızsa hata fırlatır ve yeni dosyayı siler', (t) => {
  const dir = makeTempDir(t);
  const db = createSourceDb(dir);
  try {
    const backupDir = path.join(dir, 'backups');
    const target = path.join(backupDir, 'bot-20261217-100000-123.db');
    assert.throws(
      () =>
        createBackup({
          db,
          backupDir,
          now: new Date('2026-12-17T10:00:00.123Z'),
          verify: () => false,
        }),
      /doğrulanamadı/,
    );
    assert.equal(existsSync(target), false);
  } finally {
    db.close();
  }
});

test('verifyBackupFile: geçerli yedek true; eksik veya bozuk dosya false döner', (t) => {
  const dir = makeTempDir(t);
  const missing = path.join(dir, 'missing.db');
  assert.equal(verifyBackupFile(missing), false);
  assert.equal(existsSync(missing), false);

  const corrupt = path.join(dir, 'corrupt.db');
  writeFileSync(corrupt, 'not a database');
  assert.equal(verifyBackupFile(corrupt), false);

  const db = createSourceDb(dir);
  try {
    const backupDir = path.join(dir, 'backups');
    const { file } = createBackup({ db, backupDir, now: new Date('2026-12-17T10:00:00.123Z') });
    assert.equal(verifyBackupFile(file), true);
  } finally {
    db.close();
  }
});

test('scripts/backup-db.js: CLI guard, dotenv ve DISCORD_TOKEN gerektirmeyen statik kontrol', () => {
  const script = readFileSync(new URL('../scripts/backup-db.js', import.meta.url), 'utf8');
  assert.ok(script.includes("import 'dotenv/config';"));
  assert.ok(script.includes('import.meta.url === pathToFileURL(process.argv[1]).href'));
  assert.ok(script.includes('pathToFileURL'));
  assert.ok(script.includes('createBackup'));
  assert.ok(script.includes('failed.length > 0'));
  assert.ok(script.includes('console.warn'));
  assert.ok(script.includes('openDatabase'));
  assert.ok(script.includes('DB_PATH'));
  assert.ok(script.includes('process.exitCode = 1'));
  assert.ok(!script.includes('DISCORD_TOKEN'));
  assert.ok(!script.includes('loadConfig'));
});
