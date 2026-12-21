import { LIMITS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { text } from '../ui/text.js';

export const DEFAULT_SETTINGS = Object.freeze({
  djRoleId: null,
  stay247: false,
  stayChannelId: null,
  defaultVolume: LIMITS.VOLUME_DEFAULT,
  maxBitrate: true,
});

const PATCH_KEYS = Object.freeze([
  'djRoleId',
  'stay247',
  'stayChannelId',
  'defaultVolume',
  'maxBitrate',
]);

function validateNullableId(value) {
  if (value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new ValidationError(text.errors.generic);
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function validateBoolean(value) {
  if (typeof value !== 'boolean') {
    throw new ValidationError(text.errors.generic);
  }
  return value;
}

function validateVolume(value) {
  if (!Number.isInteger(value) || value < LIMITS.VOLUME_MIN || value > LIMITS.VOLUME_MAX) {
    throw new ValidationError(text.errors.invalidVolume);
  }
  return value;
}

function validatePatch(patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new RangeError('Ayar güncellemesi bir nesne olmalı');
  }
  const validated = {};
  for (const key of Object.keys(patch)) {
    if (!PATCH_KEYS.includes(key)) {
      throw new RangeError(`Bilinmeyen ayar anahtarı: ${key}`);
    }
  }
  if (Object.hasOwn(patch, 'djRoleId')) {
    validated.djRoleId = validateNullableId(patch.djRoleId);
  }
  if (Object.hasOwn(patch, 'stayChannelId')) {
    validated.stayChannelId = validateNullableId(patch.stayChannelId);
  }
  if (Object.hasOwn(patch, 'stay247')) {
    validated.stay247 = validateBoolean(patch.stay247);
  }
  if (Object.hasOwn(patch, 'maxBitrate')) {
    validated.maxBitrate = validateBoolean(patch.maxBitrate);
  }
  if (Object.hasOwn(patch, 'defaultVolume')) {
    validated.defaultVolume = validateVolume(patch.defaultVolume);
  }
  return validated;
}

function rowToSettings(row) {
  return {
    guildId: row.guild_id,
    djRoleId: row.dj_role_id,
    stay247: row.stay_247 === 1,
    stayChannelId: row.stay_channel_id,
    defaultVolume: row.default_volume,
    maxBitrate: row.max_bitrate === 1,
  };
}

export function createSettingsService(db, { now = Date.now } = {}) {
  const selectStmt = db.prepare('SELECT * FROM guild_settings WHERE guild_id = ?');
  const upsertStmt = db.prepare(`
    INSERT INTO guild_settings (
      guild_id,
      dj_role_id,
      stay_247,
      stay_channel_id,
      default_volume,
      max_bitrate,
      updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(guild_id) DO UPDATE SET
      dj_role_id = excluded.dj_role_id,
      stay_247 = excluded.stay_247,
      stay_channel_id = excluded.stay_channel_id,
      default_volume = excluded.default_volume,
      max_bitrate = excluded.max_bitrate,
      updated_at = excluded.updated_at
  `);
  const listStay247Stmt = db.prepare(`
    SELECT guild_id, stay_channel_id, default_volume, dj_role_id
    FROM guild_settings
    WHERE stay_247 = 1 AND stay_channel_id IS NOT NULL
    ORDER BY guild_id ASC
  `);

  function get(guildId) {
    const row = selectStmt.get(guildId);
    if (!row) {
      return { guildId, ...DEFAULT_SETTINGS };
    }
    return rowToSettings(row);
  }

  function update(guildId, patch) {
    const validated = validatePatch(patch);
    const current = get(guildId);
    const merged = {
      djRoleId: Object.hasOwn(validated, 'djRoleId') ? validated.djRoleId : current.djRoleId,
      stay247: Object.hasOwn(validated, 'stay247') ? validated.stay247 : current.stay247,
      stayChannelId: Object.hasOwn(validated, 'stayChannelId')
        ? validated.stayChannelId
        : current.stayChannelId,
      defaultVolume: Object.hasOwn(validated, 'defaultVolume')
        ? validated.defaultVolume
        : current.defaultVolume,
      maxBitrate: Object.hasOwn(validated, 'maxBitrate')
        ? validated.maxBitrate
        : current.maxBitrate,
    };
    const updatedAt = Math.trunc(now());
    upsertStmt.run(
      guildId,
      merged.djRoleId,
      merged.stay247 ? 1 : 0,
      merged.stayChannelId,
      merged.defaultVolume,
      merged.maxBitrate ? 1 : 0,
      updatedAt,
    );
    return get(guildId);
  }

  function listStay247() {
    return listStay247Stmt.all().map((row) => ({
      guildId: row.guild_id,
      stayChannelId: row.stay_channel_id,
      defaultVolume: row.default_volume,
      djRoleId: row.dj_role_id,
    }));
  }

  return { get, update, listStay247 };
}
