import test from 'node:test';
import assert from 'node:assert/strict';
import { collectHealth } from '../src/core/health.js';
import { createTempDb } from './helpers/tempDb.js';

function makeLavalink(impl) {
  return {
    async getStatus() {
      return impl();
    },
  };
}

function makeMusic(impl) {
  return {
    getStats() {
      return impl();
    },
  };
}

test('collectHealth: geçici DB, sahte lavalink/music, migration 1/1 ve uptime hesabı', async () => {
  const { db, cleanup } = createTempDb();
  try {
    const rssBeforeMb = Math.round(process.memoryUsage().rss / 1048576);
    const health = await collectHealth({
      db,
      config: { ownerIds: [] },
      lavalink: makeLavalink(() => ({ ready: true, nodes: [{ name: 'n1' }, { name: 'n2' }] })),
      music: makeMusic(() => ({ connectedGuilds: 2, activeTracks: 1, queuedTracks: 3 })),
      startedAt: 100_000,
      now: () => 161_900,
    });
    const rssAfterMb = Math.round(process.memoryUsage().rss / 1048576);

    assert.equal(health.dbOk, true);
    assert.deepEqual(health.migrations, { applied: 1, total: 1 });
    assert.equal(health.uptimeSec, 61);
    assert.equal(Number.isInteger(health.memoryMb), true);
    assert.ok(health.memoryMb > 0);
    // collectHealth kendi RSS ölçümünü test okumaları arasında yapar; GC/anlık
    // artış nedeniyle birebir eşitlik flaky'dir. Toleranslı aralık kontrolü.
    const toleranceMb = 64;
    const lower = Math.min(rssBeforeMb, rssAfterMb) - toleranceMb;
    const upper = Math.max(rssBeforeMb, rssAfterMb) + toleranceMb;
    assert.ok(
      health.memoryMb >= lower && health.memoryMb <= upper,
      `memoryMb ${health.memoryMb} beklenen aralıkta değil: [${lower}, ${upper}]`,
    );
    assert.ok(
      health.memoryMb < 65536,
      `memoryMb ${health.memoryMb} makul MB sınırının altında olmalı`,
    );
    assert.deepEqual(health.lavalink, {
      ready: true,
      nodes: [{ name: 'n1' }, { name: 'n2' }],
    });
    assert.equal(health.connectedGuilds, 2);
    assert.equal(health.activeTracks, 1);
    assert.equal(health.queuedTracks, 3);
  } finally {
    cleanup();
  }
});

test('collectHealth: uptime başlangıç yoksa veya negatifse 0 ya da sıfırlanır', async () => {
  const db = { pragma: () => 'ok' };
  const migrationStatus = () => ({ applied: [], total: 0 });
  const base = {
    db,
    config: {},
    lavalink: makeLavalink(() => ({ ready: true, nodes: [] })),
    music: makeMusic(() => ({ connectedGuilds: 0, activeTracks: 0, queuedTracks: 0 })),
    migrationStatus,
  };

  const missingStart = await collectHealth({ ...base, now: () => 50_000 });
  assert.equal(missingStart.uptimeSec, 0);

  const beforeStart = await collectHealth({ ...base, startedAt: 80_000, now: () => 50_000 });
  assert.equal(beforeStart.uptimeSec, 0);

  const nonFinite = await collectHealth({ ...base, startedAt: Number.NaN, now: () => 50_000 });
  assert.equal(nonFinite.uptimeSec, 0);
});

test('collectHealth: DB pragma fırlatırsa dbOk false, migration hata olursa 0/0', async () => {
  const brokenDb = {
    pragma() {
      throw new Error('db kilitli');
    },
    exec() {
      throw new Error('db bozuk');
    },
  };
  const health = await collectHealth({
    db: brokenDb,
    config: {},
    lavalink: makeLavalink(() => ({ ready: false, nodes: [] })),
    music: makeMusic(() => ({ connectedGuilds: 0, activeTracks: 0, queuedTracks: 0 })),
    startedAt: 0,
    now: () => 1_000,
  });
  assert.equal(health.dbOk, false);
  assert.deepEqual(health.migrations, { applied: 0, total: 0 });
});

test('collectHealth: pragma farklı sonuç dönerse dbOk false', async () => {
  const db = { pragma: () => 'corrupt' };
  const health = await collectHealth({
    db,
    config: {},
    lavalink: makeLavalink(() => ({ ready: true, nodes: [] })),
    music: makeMusic(() => ({ connectedGuilds: 0, activeTracks: 0, queuedTracks: 0 })),
    migrationStatus: () => ({ applied: [], total: 0 }),
    startedAt: 0,
    now: () => 1_000,
  });
  assert.equal(health.dbOk, false);
});

test('collectHealth: lavalink.getStatus fırlatırsa ready false ve boş nodes', async () => {
  const health = await collectHealth({
    db: { pragma: () => 'ok' },
    config: {},
    lavalink: {
      getStatus() {
        throw new Error('node down');
      },
    },
    music: makeMusic(() => ({ connectedGuilds: 1, activeTracks: 0, queuedTracks: 0 })),
    migrationStatus: () => ({ applied: [], total: 0 }),
    startedAt: 0,
    now: () => 1_000,
  });
  assert.deepEqual(health.lavalink, { ready: false, nodes: [] });
  assert.equal(health.connectedGuilds, 1);
});

test('collectHealth: lavalink eksik/bozuk alanlarını normalize eder', async () => {
  const health = await collectHealth({
    db: { pragma: () => 'ok' },
    config: {},
    lavalink: makeLavalink(() => ({ ready: 1, nodes: 'nope' })),
    music: makeMusic(() => ({ connectedGuilds: 0, activeTracks: 0, queuedTracks: 0 })),
    migrationStatus: () => ({ applied: [], total: 0 }),
    startedAt: 0,
    now: () => 1_000,
  });
  assert.deepEqual(health.lavalink, { ready: true, nodes: [] });

  const missing = await collectHealth({
    db: { pragma: () => 'ok' },
    config: {},
    lavalink: {},
    music: makeMusic(() => ({ connectedGuilds: 0, activeTracks: 0, queuedTracks: 0 })),
    migrationStatus: () => ({ applied: [], total: 0 }),
    startedAt: 0,
    now: () => 1_000,
  });
  assert.deepEqual(missing.lavalink, { ready: false, nodes: [] });
});

test('collectHealth: music.getStats fırlatırsa sayaçlar sıfırlanır', async () => {
  const health = await collectHealth({
    db: { pragma: () => 'ok' },
    config: {},
    lavalink: makeLavalink(() => ({ ready: true, nodes: [] })),
    music: {
      getStats() {
        throw new Error('bozuk');
      },
    },
    migrationStatus: () => ({ applied: [], total: 0 }),
    startedAt: 0,
    now: () => 1_000,
  });
  assert.equal(health.connectedGuilds, 0);
  assert.equal(health.activeTracks, 0);
  assert.equal(health.queuedTracks, 0);
});

test('collectHealth: migrationStatus fırlatırsa 0/0, sayısal applied desteklenir', async () => {
  const failing = await collectHealth({
    db: { pragma: () => 'ok' },
    config: {},
    lavalink: makeLavalink(() => ({ ready: true, nodes: [] })),
    music: makeMusic(() => ({ connectedGuilds: 0, activeTracks: 0, queuedTracks: 0 })),
    migrationStatus() {
      throw new Error('migration okunamadı');
    },
    startedAt: 0,
    now: () => 1_000,
  });
  assert.deepEqual(failing.migrations, { applied: 0, total: 0 });

  const numeric = await collectHealth({
    db: { pragma: () => 'ok' },
    config: {},
    lavalink: makeLavalink(() => ({ ready: true, nodes: [] })),
    music: makeMusic(() => ({ connectedGuilds: 0, activeTracks: 0, queuedTracks: 0 })),
    migrationStatus: async () => ({ applied: 2, total: 3 }),
    startedAt: 0,
    now: () => 1_000,
  });
  assert.deepEqual(numeric.migrations, { applied: 2, total: 3 });
});
