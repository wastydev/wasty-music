import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { createTempDb } from './helpers/tempDb.js';
import { openDatabase, closeDatabase } from '../src/database/db.js';
import { migrate, getMigrationStatus } from '../src/database/migrate.js';

test('pragma değerleri ve migration idempotentliği', () => {
  const { db, cleanup } = createTempDb();
  try {
    assert.equal(db.pragma('foreign_keys', { simple: true }), 1);
    assert.ok(db.pragma('busy_timeout', { simple: true }) >= 5000);
    assert.equal(db.pragma('journal_mode', { simple: true }), 'wal');
    assert.deepEqual(migrate(db).appliedNow, []);
    assert.equal(getMigrationStatus(db).applied.length, 1);
    db.prepare(
      'INSERT INTO guild_settings (guild_id, dj_role_id, stay_247, stay_channel_id, default_volume, max_bitrate, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run('g1', null, 1, null, 80, 1, 1);
    db.prepare(
      'INSERT INTO playlists (user_id, guild_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    ).run('u1', 'g1', 'Favori', 1, 1);
    const id = db.prepare("SELECT id FROM playlists WHERE name = 'favori'").get().id;
    db.prepare(
      'INSERT INTO playlist_tracks (playlist_id, position, title, author, uri, duration) VALUES (?, 0, ?, ?, ?, ?)',
    ).run(id, 't', 'a', 'https://x', 1000);
    db.prepare('DELETE FROM playlists WHERE id = ?').run(id);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM playlist_tracks').get().c, 0);
    assert.throws(() =>
      db.prepare("UPDATE guild_settings SET default_volume = 151 WHERE guild_id = 'g1'").run(),
    );
  } finally {
    db.close();
    cleanup();
  }
});

test('openDatabase dosya tabanlı DBde WAL modunu doğrular, :memory: zorlanmaz', () => {
  const { db, cleanup } = createTempDb();
  try {
    assert.equal(db.pragma('journal_mode', { simple: true }), 'wal');
  } finally {
    cleanup();
  }
  const memDb = openDatabase(':memory:');
  try {
    assert.notEqual(memDb.pragma('journal_mode', { simple: true }), 'wal');
  } finally {
    closeDatabase(memDb);
  }
});

test('getMigrationStatus migration tablosu olmayan readonly DBde yazmadan tüm dosyaları pending döner', () => {
  const dir = mkdtempSync(join(tmpdir(), 'music-db-'));
  try {
    const dbPath = join(dir, 'empty.db');
    const init = new Database(dbPath);
    init.close();
    const readonlyDb = new Database(dbPath, { readonly: true, fileMustExist: true });
    try {
      assert.deepEqual(getMigrationStatus(readonlyDb), {
        applied: [],
        total: 1,
        pending: ['001_init.sql'],
      });
    } finally {
      readonlyDb.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('getMigrationStatus migrate edilmiş readonly DBde uygulananları döner, pending boştur', () => {
  const dir = mkdtempSync(join(tmpdir(), 'music-db-'));
  try {
    const dbPath = join(dir, 'migrated.db');
    const writer = openDatabase(dbPath);
    try {
      migrate(writer);
    } finally {
      writer.close();
    }
    const readonlyDb = new Database(dbPath, { readonly: true, fileMustExist: true });
    try {
      const status = getMigrationStatus(readonlyDb);
      assert.deepEqual(status.pending, []);
      assert.deepEqual(status.applied, ['001_init.sql']);
      assert.equal(status.total, 1);
    } finally {
      readonlyDb.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test(':memory: bağlantısı, CHECK kısıtları ve migration durumu', () => {
  const memDb = openDatabase(':memory:');
  try {
    assert.deepEqual(getMigrationStatus(memDb), {
      applied: [],
      total: 1,
      pending: ['001_init.sql'],
    });
    const result = migrate(memDb);
    assert.deepEqual(result, { appliedNow: [1], applied: 1, total: 1 });
    memDb
      .prepare(
        'INSERT INTO guild_settings (guild_id, default_volume, max_bitrate, stay_247, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run('g1', 80, 1, 1, 1);
    assert.throws(() =>
      memDb.prepare('UPDATE guild_settings SET stay_247 = 2 WHERE guild_id = ?').run('g1'),
    );
    assert.throws(() =>
      memDb.prepare('UPDATE guild_settings SET max_bitrate = 2 WHERE guild_id = ?').run('g1'),
    );
    assert.throws(() =>
      memDb.prepare('UPDATE guild_settings SET default_volume = 151 WHERE guild_id = ?').run('g1'),
    );
    const playlist = memDb
      .prepare(
        'INSERT INTO playlists (user_id, guild_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run('u1', 'g1', 'Favori', 1, 1);
    const id = playlist.lastInsertRowid;
    assert.throws(() =>
      memDb
        .prepare('INSERT INTO playlist_tracks (playlist_id, position, title) VALUES (?, ?, ?)')
        .run(id, -1, 't'),
    );
  } finally {
    closeDatabase(memDb);
  }
});
