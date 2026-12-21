import { LIMITS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { text } from '../ui/text.js';

function normalizeName(name) {
  const trimmed = String(name ?? '').trim();
  if (trimmed.length < 1 || trimmed.length > LIMITS.PLAYLIST_NAME_MAX) {
    throw new ValidationError(text.errors.playlistName);
  }
  return trimmed;
}

function normalizeLookupName(name) {
  return String(name ?? '').trim();
}

function normalizeTracks(tracks) {
  if (!Array.isArray(tracks) || tracks.length === 0) {
    throw new ValidationError(text.errors.queueEmpty);
  }
  const kept = tracks.slice(0, LIMITS.PLAYLIST_TRACKS_MAX).map((track) => {
    if (track === null || typeof track !== 'object') {
      throw new ValidationError(text.errors.playlistTrack);
    }
    const uri = typeof track.uri === 'string' ? track.uri.trim() : '';
    if (uri.length === 0) {
      throw new ValidationError(text.errors.playlistTrack);
    }
    return {
      title: track.title ?? uri,
      author: track.author ?? '',
      uri,
      duration: Number.isFinite(track.duration) ? track.duration : 0,
    };
  });
  return { kept, truncated: tracks.length - kept.length };
}

export const FAVORITES_PLAYLIST_NAME = 'Favoriler';

export function createPlaylistService(db, { now = Date.now } = {}) {
  const selectByNameStmt = db.prepare(`
    SELECT id, name, created_at, updated_at
    FROM playlists
    WHERE user_id = ? AND guild_id = ? AND name = ?
  `);
  const countByOwnerStmt = db.prepare(
    'SELECT COUNT(*) AS c FROM playlists WHERE user_id = ? AND guild_id = ?',
  );
  const insertPlaylistStmt = db.prepare(`
    INSERT INTO playlists (user_id, guild_id, name, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `);
  const updatePlaylistStmt = db.prepare(`
    UPDATE playlists
    SET name = ?, updated_at = ?
    WHERE id = ?
  `);
  const deleteTracksStmt = db.prepare('DELETE FROM playlist_tracks WHERE playlist_id = ?');
  const insertTrackStmt = db.prepare(`
    INSERT INTO playlist_tracks (playlist_id, position, title, author, uri, duration)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const deletePlaylistStmt = db.prepare(`
    DELETE FROM playlists
    WHERE user_id = ? AND guild_id = ? AND name = ?
  `);
  const selectTracksStmt = db.prepare(`
    SELECT title, author, uri, duration
    FROM playlist_tracks
    WHERE playlist_id = ?
    ORDER BY position ASC
  `);
  const listStmt = db.prepare(`
    SELECT
      p.id,
      p.name,
      (
        SELECT COUNT(*)
        FROM playlist_tracks t
        WHERE t.playlist_id = p.id
      ) AS track_count,
      p.created_at,
      p.updated_at
    FROM playlists p
    WHERE p.user_id = ? AND p.guild_id = ?
    ORDER BY p.updated_at DESC, p.name ASC
  `);

  const saveTracks = db.transaction(({ userId, guildId, name, tracks }) => {
    const normalizedName = normalizeName(name);
    const { kept, truncated } = normalizeTracks(tracks);
    const timestamp = Math.trunc(now());

    const existing = selectByNameStmt.get(userId, guildId, normalizedName);
    let playlistId;
    let createdAt;
    if (existing) {
      playlistId = existing.id;
      createdAt = existing.created_at;
      updatePlaylistStmt.run(normalizedName, timestamp, playlistId);
      deleteTracksStmt.run(playlistId);
    } else {
      const { c } = countByOwnerStmt.get(userId, guildId);
      if (c >= LIMITS.PLAYLIST_MAX_PER_USER) {
        throw new ValidationError(text.errors.playlistLimit);
      }
      createdAt = timestamp;
      const info = insertPlaylistStmt.run(userId, guildId, normalizedName, createdAt, timestamp);
      playlistId = Number(info.lastInsertRowid);
    }

    kept.forEach((track, position) => {
      insertTrackStmt.run(
        playlistId,
        position,
        track.title,
        track.author,
        track.uri,
        track.duration,
      );
    });

    return {
      playlist: {
        id: playlistId,
        name: normalizedName,
        trackCount: kept.length,
        createdAt,
        updatedAt: timestamp,
      },
      truncated,
    };
  });

  function get({ userId, guildId, name }) {
    const lookupName = normalizeLookupName(name);
    if (lookupName.length === 0) {
      return null;
    }
    const row = selectByNameStmt.get(userId, guildId, lookupName);
    if (!row) {
      return null;
    }
    const tracks = selectTracksStmt.all(row.id);
    return {
      playlist: {
        id: row.id,
        name: row.name,
        trackCount: tracks.length,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
      tracks,
    };
  }

  function list({ userId, guildId }) {
    return listStmt.all(userId, guildId).map((row) => ({
      id: row.id,
      name: row.name,
      trackCount: row.track_count,
      updatedAt: row.updated_at,
    }));
  }

  function remove({ userId, guildId, name }) {
    const lookupName = normalizeLookupName(name);
    if (lookupName.length === 0) {
      return false;
    }
    return deletePlaylistStmt.run(userId, guildId, lookupName).changes > 0;
  }

  /**
   * Kişisel favori listesinde parçayı ekler/çıkarır. Liste boşalırsa silinir.
   * @param {{ userId: string, guildId: string, track: object }} params
   * @returns {{ added: boolean, name: string, trackCount: number }}
   */
  function toggleFavorite({ userId, guildId, track } = {}) {
    if (!track || typeof track !== 'object') {
      throw new ValidationError(text.errors.playlistTrack);
    }
    const uri = typeof track.uri === 'string' ? track.uri.trim() : '';
    if (uri.length === 0) {
      throw new ValidationError(text.errors.playlistTrack);
    }
    const existing = get({ userId, guildId, name: FAVORITES_PLAYLIST_NAME });
    const tracks = existing ? existing.tracks : [];
    const index = tracks.findIndex((entry) => String(entry?.uri ?? '').trim() === uri);
    if (index >= 0) {
      const remaining = tracks.filter((_, i) => i !== index);
      if (remaining.length === 0) {
        remove({ userId, guildId, name: FAVORITES_PLAYLIST_NAME });
        return { added: false, name: FAVORITES_PLAYLIST_NAME, trackCount: 0 };
      }
      const saved = saveTracks({
        userId,
        guildId,
        name: FAVORITES_PLAYLIST_NAME,
        tracks: remaining,
      });
      return {
        added: false,
        name: FAVORITES_PLAYLIST_NAME,
        trackCount: saved.playlist.trackCount,
      };
    }
    if (tracks.length >= LIMITS.PLAYLIST_TRACKS_MAX) {
      throw new ValidationError(text.errors.playlistLimit);
    }
    const saved = saveTracks({
      userId,
      guildId,
      name: FAVORITES_PLAYLIST_NAME,
      tracks: [...tracks, track],
    });
    return { added: true, name: FAVORITES_PLAYLIST_NAME, trackCount: saved.playlist.trackCount };
  }

  function searchNames({ userId, guildId, query = '', limit = 25 }) {
    const safeLimit = Number.isFinite(limit) ? Math.max(0, Math.trunc(limit)) : 0;
    if (safeLimit === 0) {
      return [];
    }
    const needle = String(query ?? '')
      .trim()
      .toLowerCase();
    const names = [];
    for (const row of listStmt.all(userId, guildId)) {
      if (needle.length === 0 || row.name.toLowerCase().includes(needle)) {
        names.push(row.name);
        if (names.length >= safeLimit) {
          break;
        }
      }
    }
    return names;
  }

  return { saveTracks, get, list, remove, toggleFavorite, searchNames };
}
