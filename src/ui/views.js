import { createEmbed } from './embeds.js';
import { formatDuration, progressBar } from '../utils/format.js';
import { maxBitrateForTier } from '../services/voiceService.js';
import { LIMITS } from '../config/constants.js';
import { text as defaultText } from './text.js';

function resolveText(text) {
  return text ?? defaultText;
}

function isLiveTrack(track) {
  return Boolean(track?.isStream) || !(track?.duration > 0);
}

function trackLabel(track, fallback) {
  return track?.title ?? fallback ?? '';
}

function trackAuthor(track) {
  return track?.author ?? '';
}

function isHttpUrl(value) {
  return typeof value === 'string' && /^https?:\/\/\S+$/i.test(value.trim());
}

function safeLinkText(value) {
  return String(value ?? '')
    .replace(/\[/g, '(')
    .replace(/\]/g, ')');
}

function safeLinkUrl(value) {
  return String(value ?? '')
    .trim()
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29')
    .replace(/ /g, '%20');
}

/**
 * Parça başlığını tıklanabilir markdown bağlantısına çevirir (uri yoksa düz başlık).
 * @param {{ title?: string, uri?: string } | null | undefined} track
 * @param {string} [fallback]
 * @returns {string}
 */
export function trackTitleLink(track, fallback) {
  const title = trackLabel(track, fallback);
  if (isHttpUrl(track?.uri)) {
    return `[${safeLinkText(title)}](${safeLinkUrl(track.uri)})`;
  }
  return String(title ?? '');
}

function trackDurationText(track, t) {
  return isLiveTrack(track) ? t.music.live : formatDuration(track?.duration ?? 0);
}

/**
 * Parça etiketi: başlık ve varsa yazar (`Başlık — Yazar`).
 * @param {{ title?: string, author?: string } | null | undefined} track
 * @param {string} [fallback]
 * @returns {string | undefined}
 */
export function formatTrackLabel(track, fallback) {
  const title = track?.title ?? fallback;
  return track?.author ? `${title} — ${track.author}` : title;
}

/**
 * Now playing kartı embed'i.
 * @param {{ track?: object, snapshot?: object, text?: object }} params
 * @returns {import('discord.js').EmbedBuilder}
 */
export function buildNowPlayingEmbed({ track, snapshot, text, now = Date.now() } = {}) {
  const t = resolveText(text);
  const title = trackLabel(track, t.music.unknownTitle);
  const live = isLiveTrack(track);
  const paused = Boolean(snapshot?.paused);
  const position = snapshot?.position ?? 0;
  const duration = track?.duration ?? 0;
  const uri = isHttpUrl(track?.uri) ? track.uri.trim() : null;
  const lines = [];
  const author = trackAuthor(track);
  if (author) {
    lines.push(`🎤 **${safeLinkText(author)}**`);
  }
  if (track?.requesterId) {
    lines.push(t.music.requestedByLabel(track.requesterId));
  }
  if (live) {
    lines.push(`🔴 **${t.music.live}**`);
  } else {
    lines.push(
      `\`${formatDuration(position)}\` ${progressBar(position, duration)} \`${formatDuration(duration)}\``,
    );
    if (!paused && duration > 0) {
      const endsAt = Math.floor((now + (duration - position)) / 1000);
      lines.push(t.music.endsIn(endsAt));
    }
  }
  const fields = [
    { name: t.music.status, value: paused ? t.music.paused : t.music.playing, inline: true },
    { name: t.music.volume, value: `🔊 %${snapshot?.volume ?? 0}`, inline: true },
    {
      name: t.music.filter,
      value: `🎛️ ${t.music.filterLabels[snapshot?.filter] ?? snapshot?.filter ?? 'off'}`,
      inline: true,
    },
    {
      name: t.music.loop,
      value: `🔁 ${t.music.loopLabels[snapshot?.loop] ?? snapshot?.loop ?? 'off'}`,
      inline: true,
    },
    {
      name: t.music.queue,
      value: `📋 ${snapshot?.queueSize ?? snapshot?.upcoming?.length ?? 0}`,
      inline: true,
    },
  ];
  return createEmbed({
    title,
    url: uri ?? undefined,
    description: lines.join('\n'),
    fields,
    thumbnail: track?.thumbnail ?? undefined,
    color: paused ? 'warning' : 'primary',
    footer: t.music.nowPlayingFooter,
  });
}

/**
 * Kuyruğa yeni eklenen parça(lar) embed'i.
 * @param {{
 *   tracks?: object[],
 *   added?: number,
 *   skipped?: number,
 *   current?: object | null,
 *   queueSize?: number,
 *   text?: object
 * }} params
 * @returns {import('discord.js').EmbedBuilder}
 */
export function buildQueuedTracksEmbed({
  tracks,
  added = 0,
  skipped = 0,
  current,
  queueSize = 0,
  position,
  text,
} = {}) {
  const t = resolveText(text);
  const list = Array.isArray(tracks) ? tracks : [];
  const fields = [];
  let description;
  let thumbnail;
  if (list.length === 1) {
    const track = list[0];
    thumbnail = track?.thumbnail ?? undefined;
    const lines = [`**${trackTitleLink(track, t.music.unknownTitle)}**`];
    if (track?.author) {
      lines.push(`🎤 ${safeLinkText(track.author)}`);
    }
    description = lines.join('\n');
    fields.push({ name: t.music.duration, value: trackDurationText(track, t), inline: true });
    fields.push({ name: t.music.position, value: `#${position ?? queueSize}`, inline: true });
    fields.push({ name: t.music.queue, value: String(queueSize), inline: true });
    if (track?.requesterId) {
      fields.push({ name: t.music.requestedBy, value: `<@${track.requesterId}>`, inline: true });
    }
  } else if (list.length > 1) {
    const shown = list.slice(0, 10);
    const lines = shown.map(
      (track, index) =>
        `${index + 1}. **${trackTitleLink(track, t.music.unknownTitle)}**${track?.author ? ` — ${safeLinkText(track.author)}` : ''}`,
    );
    if (list.length > shown.length) {
      lines.push(`… +${list.length - shown.length}`);
    }
    description = `${t.music.playQueuedCount(Number(added) || list.length)}\n\n${lines.join('\n')}`;
    thumbnail = list[0]?.thumbnail ?? undefined;
    fields.push({ name: t.music.queue, value: String(queueSize), inline: true });
  } else {
    description = t.music.playQueuedCount(Number(added) || 0);
    fields.push({ name: t.music.queue, value: String(queueSize), inline: true });
  }
  if (current) {
    fields.push({
      name: t.music.nowPlayingTitle,
      value: trackTitleLink(current, t.music.unknownTitle),
    });
  }
  if (skipped > 0) {
    fields.push({ name: t.common.info, value: t.music.playSkipped(skipped) });
  }
  return createEmbed({
    title: t.music.playQueued,
    description,
    fields,
    thumbnail,
    color: skipped > 0 ? 'warning' : 'success',
  });
}

/**
 * Çalmaya başlayan parça embed'i.
 * @param {{ track?: object, queueSize?: number, skipped?: number, text?: object }} params
 * @returns {import('discord.js').EmbedBuilder}
 */
export function buildStartedTrackEmbed({ track, queueSize = 0, skipped = 0, text } = {}) {
  const t = resolveText(text);
  const lines = [`**${trackTitleLink(track, t.music.unknownTitle)}**`];
  if (track?.author) {
    lines.push(`🎤 ${safeLinkText(track.author)}`);
  }
  const fields = [
    { name: t.music.duration, value: trackDurationText(track, t), inline: true },
    { name: t.music.queue, value: String(queueSize), inline: true },
  ];
  if (track?.requesterId) {
    fields.push({ name: t.music.requestedBy, value: `<@${track.requesterId}>`, inline: true });
  }
  if (skipped > 0) {
    fields.push({ name: t.common.info, value: t.music.playSkipped(skipped) });
  }
  return createEmbed({
    title: t.music.playStarted,
    description: lines.join('\n'),
    fields,
    thumbnail: track?.thumbnail ?? undefined,
    color: skipped > 0 ? 'warning' : 'success',
  });
}

/**
 * Kuyruk embed'i: özet satırı, sayfa numaraları, çalan/sıradaki listesi ve footer.
 * @param {{
 *   current?: object | null,
 *   upcoming?: object[],
 *   page?: number,
 *   pageSize?: number,
 *   loop?: string,
 *   text?: object
 * }} params
 * @returns {{ embed: import('discord.js').EmbedBuilder, page: number, totalPages: number }}
 */
export function buildQueueEmbed({
  current,
  upcoming,
  page,
  pageSize = LIMITS.QUEUE_PAGE_SIZE,
  loop,
  text,
} = {}) {
  const t = resolveText(text);
  const list = Array.isArray(upcoming) ? upcoming : [];
  const rawSize = Number(pageSize);
  const size =
    Number.isFinite(rawSize) && rawSize > 0 ? Math.trunc(rawSize) : LIMITS.QUEUE_PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(list.length / size));
  const rawPage = Number(page);
  const requested = Number.isFinite(rawPage) ? Math.trunc(rawPage) : 1;
  const clamped = Math.min(totalPages, Math.max(1, requested));
  const slice = list.slice((clamped - 1) * size, clamped * size);
  const lines = [];
  if (current) {
    const currentAuthor = safeLinkText(trackAuthor(current));
    lines.push(`**${t.music.nowPlayingTitle}**`);
    lines.push(
      `${trackTitleLink(current, t.music.unknownTitle)}${currentAuthor ? ` — ${currentAuthor}` : ''} \`${trackDurationText(current, t)}\``,
    );
    if (slice.length > 0) {
      lines.push('');
    }
  }
  for (let i = 0; i < slice.length; i++) {
    const track = slice[i];
    const number = (clamped - 1) * size + i + 1;
    const author = safeLinkText(trackAuthor(track));
    lines.push(
      `\`${String(number).padStart(2, '0')}\` ${trackTitleLink(track, t.music.unknownTitle)}${author ? ` — ${author}` : ''} \`${trackDurationText(track, t)}\``,
    );
  }
  // Özet satırı: boş kuyrukta gösterilmez; count ve toplam süre (canlılar hariç).
  const totalCount = list.length + (current ? 1 : 0);
  if (totalCount > 0) {
    let totalMs = 0;
    let hasLive = false;
    for (const track of current ? [current, ...list] : list) {
      if (isLiveTrack(track)) {
        hasLive = true;
        continue;
      }
      totalMs += track?.duration ?? 0;
    }
    const total = `${formatDuration(totalMs)}${hasLive ? ` + ${t.music.live}` : ''}`;
    lines.unshift(t.queue.summary(totalCount, total), '');
  }
  if (lines.length === 0) {
    lines.push(t.queue.empty);
  }
  const loopLabel = t.music.loopLabels[loop] ?? loop ?? 'off';
  const embed = createEmbed({
    title: t.queue.title,
    description: lines.join('\n'),
    footer: t.queue.footer(clamped, totalPages, loopLabel),
    color: 'primary',
  });
  return { embed, page: clamped, totalPages };
}

/**
 * Kanal/otomatik kalite durum embed'i.
 * @param {{
 *   snapshot?: object,
 *   settings?: object,
 *   channel?: object | null,
 *   nodeStatus?: object | null,
 *   text?: object
 * }} params
 * @returns {import('discord.js').EmbedBuilder}
 */
export function buildQualityEmbed({ snapshot, settings, channel, nodeStatus, text } = {}) {
  const t = resolveText(text);
  const channelBitrate = Number(channel?.bitrate);
  const bitrateValue = Number.isFinite(channelBitrate)
    ? `${Math.round(channelBitrate / 1000)} kbps`
    : '—';
  const premiumTier = channel?.guild?.premiumTier;
  const boostValue = premiumTier !== undefined ? String(premiumTier) : '—';
  let autoMaxValue;
  if (settings?.maxBitrate) {
    autoMaxValue = channel
      ? `${Math.round(maxBitrateForTier(premiumTier) / 1000)} kbps`
      : t.quality.disabled;
  } else {
    autoMaxValue = t.quality.disabled;
  }
  const nodeCount = nodeStatus?.nodes?.length ?? 0;
  const nodeValue = `${nodeStatus?.ready ? t.quality.ready : t.quality.unavailable} (${nodeCount} node)`;
  const fields = [
    { name: t.quality.bitrate, value: bitrateValue, inline: true },
    { name: t.quality.boost, value: boostValue, inline: true },
    { name: t.quality.autoMaxBitrate, value: autoMaxValue, inline: true },
    { name: t.quality.volume, value: `🔊 %${snapshot?.volume ?? 0}`, inline: true },
    { name: t.quality.filter, value: `🎛️ ${snapshot?.filter ?? 'off'}`, inline: true },
    { name: t.quality.nodeStatus, value: nodeValue, inline: true },
    {
      name: t.quality.ping,
      value: snapshot?.connected ? `${snapshot?.ping ?? '—'} ms` : '—',
      inline: true,
    },
    { name: t.quality.encoder, value: t.quality.encoderValue, inline: false },
  ];
  return createEmbed({
    title: t.quality.title,
    fields,
    color: nodeStatus?.ready ? 'primary' : 'warning',
  });
}

/**
 * Yardım embed'i: komutlar category'ye göre, en fazla 30 satır.
 * @param {{ commands?: Map | object[] | null, text?: object }} params
 * @returns {import('discord.js').EmbedBuilder}
 */
export function buildHelpEmbed({ commands, text } = {}) {
  const t = resolveText(text);
  const list =
    commands instanceof Map ? [...commands.values()] : Array.isArray(commands) ? commands : [];
  const limited = list.slice(0, 30);
  const groups = new Map();
  for (const command of limited) {
    if (!command) {
      continue;
    }
    const name = typeof command.data?.name === 'string' ? command.data.name : command?.name;
    if (typeof name !== 'string' || name.length === 0) {
      continue;
    }
    const description = command?.description ?? command?.data?.description ?? '';
    const category = command?.category ?? 'Genel';
    if (!groups.has(category)) {
      groups.set(category, []);
    }
    groups.get(category).push({ name, description });
  }
  const lines = [];
  for (const [category, entries] of groups.entries()) {
    lines.push(`**${category}**`);
    for (const { name, description } of entries) {
      lines.push(`\`/${name}\` — ${description}`);
    }
  }
  return createEmbed({
    title: t.help.title,
    description: lines.join('\n'),
    footer: t.help.footer,
    color: 'primary',
  });
}
