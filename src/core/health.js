import { getMigrationStatus } from '../database/migrate.js';

const EMPTY_STATS = Object.freeze({
  connectedGuilds: 0,
  activeTracks: 0,
  queuedTracks: 0,
});

function toCount(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    return 0;
  }
  return Math.trunc(number);
}

async function readMigrations(db, migrationStatus) {
  try {
    const status = await migrationStatus(db);
    const applied = Array.isArray(status?.applied)
      ? status.applied.length
      : Number(status?.applied) || 0;
    const total = Number(status?.total) || 0;
    return { applied, total };
  } catch {
    return { applied: 0, total: 0 };
  }
}

async function readLavalink(lavalink) {
  try {
    const status = await lavalink?.getStatus?.();
    return {
      ready: Boolean(status?.ready),
      nodes: Array.isArray(status?.nodes) ? status.nodes : [],
    };
  } catch {
    return { ready: false, nodes: [] };
  }
}

function readStats(music) {
  try {
    const stats = music?.getStats?.();
    return {
      connectedGuilds: toCount(stats?.connectedGuilds),
      activeTracks: toCount(stats?.activeTracks),
      queuedTracks: toCount(stats?.queuedTracks),
    };
  } catch {
    return { ...EMPTY_STATS };
  }
}

/**
 * Bot sağlık özetini toplar. Bağımlılık hataları özeti çökertmez; ilgili alan
 * güvenli varsayılana düşer.
 * @param {{
 *   db?: object,
 *   config?: object,
 *   lavalink?: object,
 *   music?: object,
 *   startedAt?: number,
 *   now?: () => number,
 *   migrationStatus?: (db: object) => object | Promise<object>
 * }} options
 */
export async function collectHealth(options = {}) {
  const {
    db,
    lavalink,
    music,
    startedAt,
    now = Date.now,
    migrationStatus = getMigrationStatus,
  } = options;

  const nowMs = Number(typeof now === 'function' ? now() : now);
  const startMs = Number(startedAt);
  const uptimeSec =
    Number.isFinite(nowMs) && Number.isFinite(startMs)
      ? Math.max(0, Math.floor((nowMs - startMs) / 1000))
      : 0;

  let dbOk = false;
  try {
    dbOk = db.pragma('integrity_check', { simple: true }) === 'ok';
  } catch {
    // integrity_check çalıştırılamazsa dbOk varsayılan false kalır.
  }

  const migrations = await readMigrations(db, migrationStatus);
  const lavalinkStatus = await readLavalink(lavalink);
  const stats = readStats(music);
  const memoryMb = Math.round(process.memoryUsage().rss / 1048576);

  return {
    uptimeSec,
    memoryMb,
    dbOk,
    migrations,
    lavalink: lavalinkStatus,
    connectedGuilds: stats.connectedGuilds,
    activeTracks: stats.activeTracks,
    queuedTracks: stats.queuedTracks,
  };
}
