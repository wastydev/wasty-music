import { text as defaultText } from '../ui/text.js';
import { buildNowPlayingEmbed } from '../ui/views.js';
import { nowPlayingComponents } from '../ui/components.js';
import { LIMITS } from '../config/constants.js';

const UNKNOWN_CHANNEL_ERROR_CODE = 10003;
const UNKNOWN_MESSAGE_ERROR_CODE = 10008;
const EPHEMERAL_MAX_LIFETIME_MS = 14 * 60 * 1000;

function isUnknownResourceError(err) {
  return (
    Boolean(err) &&
    (err?.code === UNKNOWN_CHANNEL_ERROR_CODE || err?.code === UNKNOWN_MESSAGE_ERROR_CODE)
  );
}

/**
 * İnce komut → servis → veri katmanı: now-playing kartı UI entegrasyonu.
 * @param {{ client: object, logger?: object, text?: object, setTimer?: Function, clearTimer?: Function, now?: () => number, ephemeralUpdateMs?: number, ephemeralMaxLifetimeMs?: number }} options
 * @returns {{
 *   show: (params: { guildId: string, channelId: string, track: object, snapshot: object }) => Promise<object | null>,
 *   refresh: (params: { guildId: string, track: object, snapshot: object }) => Promise<object | null>,
 *   clear: (params: { guildId: string }) => Promise<void>,
 *   startEphemeral: (params: { interaction: object, guildId: string, getSnapshot: Function, text?: object }) => object | null,
 *   destroy: () => void,
 * }}
 */
export function createNowplayingUi({
  client,
  logger,
  text,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  now = Date.now,
  ephemeralUpdateMs = LIMITS.NOWPLAYING_UPDATE_MS,
  ephemeralMaxLifetimeMs = EPHEMERAL_MAX_LIFETIME_MS,
} = {}) {
  const t = text ?? defaultText;
  const uiText = t;
  /** @type {Map<string, { channelId: string, messageId: string }>} */
  const records = new Map();
  /** @type {Set<string>} */
  const inFlight = new Set();
  /** @type {Map<unknown, () => void>} */
  const ephemeralStops = new Map();

  function warn(message, err) {
    if (typeof logger?.warn === 'function') {
      if (err) {
        logger.warn({ err }, message);
      } else {
        logger.warn({}, message);
      }
    }
  }

  async function tryResolveChannel(clientRef, channelId) {
    if (!channelId) {
      return { channel: null, err: null };
    }
    try {
      const cached = clientRef?.channels?.cache?.get?.(channelId);
      if (cached) {
        return { channel: cached, err: null };
      }
      if (typeof clientRef?.channels?.fetch === 'function') {
        return { channel: await clientRef.channels.fetch(channelId), err: null };
      }
      return { channel: null, err: null };
    } catch (err) {
      return { channel: null, err };
    }
  }

  async function tryResolveMessage(channel, messageId) {
    if (!channel || !messageId) {
      return { message: null, err: null };
    }
    try {
      if (typeof channel.messages?.fetch === 'function') {
        return { message: await channel.messages.fetch(messageId), err: null };
      }
      if (channel.messages?.cache && typeof channel.messages.cache.get === 'function') {
        return { message: channel.messages.cache.get(messageId) ?? null, err: null };
      }
      return { message: null, err: null };
    } catch (err) {
      return { message: null, err };
    }
  }

  async function resolveChannel(clientRef, channelId) {
    return (await tryResolveChannel(clientRef, channelId)).channel;
  }

  async function resolveMessage(channel, messageId) {
    const { message, err } = await tryResolveMessage(channel, messageId);
    if (err) {
      warn('Now playing mesajı bulunamadı', err);
    }
    return message ?? null;
  }

  async function findMessage(channelId, messageId) {
    const channel = await resolveChannel(client, channelId);
    if (!channel) {
      return null;
    }
    return resolveMessage(channel, messageId);
  }

  async function editMessage(message, payload) {
    if (!message || typeof message.edit !== 'function') {
      warn('Now playing mesajı bulunamadı', null);
      return null;
    }
    try {
      return await message.edit(payload);
    } catch (err) {
      warn('Now playing mesajı güncellenemedi', err);
      return null;
    }
  }

  async function show({ guildId, channelId, track, snapshot } = {}) {
    try {
      const previous = guildId ? records.get(guildId) : null;
      if (previous) {
        await editMessage(await findMessage(previous.channelId, previous.messageId), {
          components: [],
        });
      }
      const channel = await resolveChannel(client, channelId);
      if (!channel || channel.isTextBased?.() === false) {
        warn('Now playing kanalı bulunamadı veya metin kanalı değil', null);
        return null;
      }
      const message = await channel.send({
        embeds: [buildNowPlayingEmbed({ track, snapshot, text: t })],
        components: nowPlayingComponents({
          paused: snapshot?.paused,
          loop: snapshot?.loop,
          filter: snapshot?.filter,
        }),
      });
      if (!message || typeof message.id !== 'string') {
        warn('Now playing mesajı gönderilemedi', null);
        return null;
      }
      if (guildId) {
        records.set(guildId, { channelId, messageId: message.id });
      }
      return message;
    } catch (err) {
      warn('Now playing kartı gösterilemedi', err);
      return null;
    }
  }

  async function refresh({ guildId, track, snapshot } = {}) {
    const record = guildId ? records.get(guildId) : null;
    if (!record) {
      return null;
    }
    // Aynı guild için eşzamanlı refresh çağrıları ilkini bir kez çalıştırır;
    // gelen yarıda kalmış refresh'leri atlar.
    if (inFlight.has(guildId)) {
      return null;
    }
    inFlight.add(guildId);
    try {
      const { channel, err: channelErr } = await tryResolveChannel(client, record.channelId);
      if (channelErr) {
        if (isUnknownResourceError(channelErr)) {
          records.delete(guildId);
        }
        warn('Now playing mesajı bulunamadı', channelErr);
        return null;
      }
      if (!channel) {
        warn('Now playing mesajı bulunamadı', null);
        return null;
      }
      const { message, err: messageErr } = await tryResolveMessage(channel, record.messageId);
      if (messageErr) {
        if (isUnknownResourceError(messageErr)) {
          records.delete(guildId);
        }
        warn('Now playing mesajı bulunamadı', messageErr);
        return null;
      }
      if (!message || typeof message.edit !== 'function') {
        warn('Now playing mesajı bulunamadı', null);
        return null;
      }
      return await message.edit({
        embeds: [buildNowPlayingEmbed({ track, snapshot, text: t })],
        components: nowPlayingComponents({
          paused: snapshot?.paused,
          loop: snapshot?.loop,
          filter: snapshot?.filter,
        }),
      });
    } catch (err) {
      warn('Now playing kartı güncellenemedi', err);
      return null;
    } finally {
      inFlight.delete(guildId);
    }
  }

  async function clear({ guildId } = {}) {
    try {
      const record = guildId ? records.get(guildId) : null;
      if (record) {
        // Kayıt, mesaj düzenlenmeden önce silinir; bu arada gelen
        // refresh eski mesaja buton basmamalı.
        records.delete(guildId);
      }
      if (record) {
        await editMessage(await findMessage(record.channelId, record.messageId), {
          components: [],
        });
      }
    } catch (err) {
      warn('Now playing kartı temizlenemedi', err);
    }
  }

  /**
   * Ephemeral `/nowplaying` kartını, etkileşim token'ı geçerli olduğu sürece
   * periyodik olarak yeniler. Parça biterse/bağlantı koparsa veya edit hata
   * verirse kendini durdurur.
   * @param {{ interaction: object, guildId: string, getSnapshot?: Function, text?: object }} params
   * @returns {{ stop: () => void } | null}
   */
  function startEphemeral({ interaction, guildId, getSnapshot, text: customText } = {}) {
    if (!interaction || typeof interaction.editReply !== 'function') {
      return null;
    }
    const key = interaction.id ?? interaction;
    ephemeralStops.get(key)?.();
    const state = { stopped: false, timerId: null };
    const cardText = customText ?? uiText;
    const startedAt = now();

    const stop = () => {
      if (state.stopped) {
        return;
      }
      state.stopped = true;
      if (state.timerId !== null) {
        try {
          clearTimer(state.timerId);
        } catch {
          // Timer temizliği best-effort.
        }
        state.timerId = null;
      }
      if (ephemeralStops.get(key) === stop) {
        ephemeralStops.delete(key);
      }
    };
    ephemeralStops.set(key, stop);

    const schedule = () => {
      if (state.stopped) {
        return;
      }
      const elapsed = now() - startedAt;
      const remaining = ephemeralMaxLifetimeMs - elapsed;
      if (remaining <= 0) {
        stop();
        return;
      }
      const delay = Math.min(ephemeralUpdateMs, remaining);
      let timerId = null;
      const tick = async () => {
        if (state.stopped || state.timerId !== timerId) {
          return;
        }
        state.timerId = null;
        if (now() - startedAt >= ephemeralMaxLifetimeMs) {
          stop();
          return;
        }
        try {
          const snapshot = typeof getSnapshot === 'function' ? getSnapshot(guildId) : null;
          if (!snapshot?.connected || !snapshot?.current) {
            stop();
            return;
          }
          await interaction.editReply({
            embeds: [buildNowPlayingEmbed({ track: snapshot.current, snapshot, text: cardText })],
            components: nowPlayingComponents({
              paused: snapshot.paused,
              loop: snapshot.loop,
              filter: snapshot.filter,
            }),
          });
        } catch (err) {
          warn('Now playing ephemeral kartı güncellenemedi', err);
          stop();
          return;
        }
        schedule();
      };
      timerId = setTimer(tick, delay);
      state.timerId = timerId;
      if (timerId && typeof timerId.unref === 'function') {
        timerId.unref();
      }
    };

    schedule();
    return { stop };
  }

  function destroy() {
    for (const stop of [...ephemeralStops.values()]) {
      stop();
    }
    ephemeralStops.clear();
  }

  return { show, refresh, clear, startEphemeral, destroy };
}
