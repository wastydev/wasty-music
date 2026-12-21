import { PermissionFlagsBits } from 'discord.js';
import { LIMITS } from '../config/constants.js';

const TIER_BITRATES = [96000, 128000, 256000, 384000];
const MAX_TIER = TIER_BITRATES.length - 1;
const QUALITY_REASON = 'Wasty Music: otomatik ses kalitesi';

/**
 * Discord ses kanalı bitrate üst sınırı (bps), boost tier'a göre.
 * Tier tamsayıya zorlanır, 0-3 aralığına clamp edilir; geçersiz değer 96000 döner.
 * @param {unknown} tier
 * @returns {96000 | 128000 | 256000 | 384000}
 */
export function maxBitrateForTier(tier) {
  const numeric = Number(tier);
  if (!Number.isFinite(numeric)) {
    return TIER_BITRATES[0];
  }
  const clamped = Math.min(MAX_TIER, Math.max(0, Math.trunc(numeric)));
  return TIER_BITRATES[clamped];
}

/**
 * Kanal için hedef bitrate'i hesaplar. Yalnızca artırır; bayrak kapalı,
 * yetki yok veya hedef mevcut bitrate'ten küçük/eşitse null döner.
 * @param {{ bitrate?: unknown, premiumTier?: unknown, autoMaxBitrate?: boolean, canManage?: boolean }} params
 * @returns {number | null}
 */
export function targetChannelBitrate({ bitrate, premiumTier, autoMaxBitrate, canManage } = {}) {
  if (!autoMaxBitrate || !canManage) {
    return null;
  }
  const target = maxBitrateForTier(premiumTier);
  const current = Number.isFinite(bitrate) ? bitrate : 0;
  if (target <= current) {
    return null;
  }
  return target;
}

/**
 * Ses kanalının bitrate'ini otomatik olarak sunucu boost tier üst sınırına yükseltir.
 * İzin kanal bazlı `permissionsFor` ile hesaplanır (kanal overwrite'ı esastır).
 * @param {object} channel
 * @param {{ autoMaxBitrate?: boolean, botMember?: object, logger?: object }} options
 * @returns {Promise<{ changed: boolean, bitrate: number | null }>}
 */
export async function applyQualityToChannel(channel, { autoMaxBitrate, botMember, logger } = {}) {
  const channelPermission = channel
    ?.permissionsFor?.(botMember)
    ?.has?.(PermissionFlagsBits.ManageChannels);
  const canManage =
    channelPermission ?? botMember?.permissions?.has?.(PermissionFlagsBits.ManageChannels) ?? false;
  const target = targetChannelBitrate({
    bitrate: channel?.bitrate,
    premiumTier: channel?.guild?.premiumTier,
    autoMaxBitrate,
    canManage,
  });
  if (target === null) {
    return { changed: false, bitrate: null };
  }
  try {
    await channel.setBitrate(target, QUALITY_REASON);
    return { changed: true, bitrate: target };
  } catch (err) {
    logger?.warn?.(
      { err, channelId: channel?.id, target },
      'Kanal ses bitrate değeri güncellenemedi',
    );
    return { changed: false, bitrate: null };
  }
}

/**
 * Yüzde ses seviyesini Lavalink `volume` değerine çevirir.
 * 0-150 aralığına clamp edilmiş tamsayı döner (×10 çarpanı yoktur;
 * `setFilterVolume` / `filters.volume` kullanılmaz).
 * @param {unknown} percent
 * @returns {number}
 */
export function volumeGain(percent) {
  const numeric = Number(percent);
  if (!Number.isFinite(numeric)) {
    return 0;
  }
  const truncated = Math.trunc(numeric);
  return Math.min(LIMITS.VOLUME_MAX, Math.max(LIMITS.VOLUME_MIN, truncated));
}
