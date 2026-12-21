import { ChannelType } from 'discord.js';
import { lookup as dnsLookup } from 'node:dns/promises';
import { LIMITS } from '../config/constants.js';
import {
  NotFoundError,
  QueueEmptyError,
  UserError,
  ValidationError,
  VoiceError,
} from '../core/errors.js';
import { getFilterPreset } from './filterService.js';
import { QueueService } from './queueService.js';
import { classifyQuery, verifyPublicUrl } from '../utils/query.js';

const LOOP_MODES = new Set(['off', 'track', 'queue']);
const SKIPPABLE_END_REASONS = new Set(['finished', 'loadFailed']);
const RESOLVE_BATCH_SIZE = 5;
const INTENTIONAL_LEAVE_TTL_MS = 4000;

/**
 * Canlı yayın parçası: isStream ya da süresi olmayan (duration<=0) parçalar.
 * @param {object | null | undefined} track
 * @returns {boolean}
 */
function isLiveTrack(track) {
  return Boolean(track?.isStream) || !(track?.duration > 0);
}

/**
 * Çalma çekirdeği: kuyruk, oynatıcı ve Lavalink olaylarını guild bazlı kilit
 * disipliniyle yönetir. DNS/resolve ağ çağrıları kilit dışında yapılır; kilide
 * giren bölüm yalnız bağlantı/kuyruk/başlatma işlerini yürütür.
 *
 * @param {{
 *   lavalink: object,
 *   settings: object,
 *   voice: object,
 *   text: object,
 *   logger: object,
 *   nowplaying?: object | null,
 *   playlists?: object | null,
 *   now?: () => number,
 *   setTimer?: Function,
 *   clearTimer?: Function,
 *   random?: () => number,
 *   lookup?: Function,
 *   emptyLeaveMs?: number,
 *   nowplayingUpdateMs?: number,
 * }} deps
 */
export function createMusicService({
  lavalink,
  settings,
  voice,
  text,
  logger,
  nowplaying: nowplayingUi = null,
  playlists: playlistsService = null,
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  random = Math.random,
  lookup = dnsLookup,
  emptyLeaveMs = LIMITS.EMPTY_LEAVE_MS,
  nowplayingUpdateMs = LIMITS.NOWPLAYING_UPDATE_MS,
} = {}) {
  /** @type {Map<string, object>} */
  const states = new Map();
  /** @type {Map<string, Promise<void>>} */
  const locks = new Map();
  /** @type {Map<string, { count: number, at: number }>} */
  const intentionalLeaves = new Map();
  /** @type {Map<string, object>} */
  const channelById = new Map();
  /** @type {Map<string, object>} */
  const leaveTimerIds = new Map();
  const subscriptions = [];

  function withGuildLock(guildId, fn) {
    const previous = locks.get(guildId) ?? Promise.resolve();
    const run = previous.then(fn);
    // Zincir hatayı yutar; başarısız bir çağrı sonraki kilit çağrılarını kilitlemez.
    locks.set(
      guildId,
      run.catch(() => {}),
    );
    return run;
  }

  function countNonBotHumans(channel) {
    if (!channel || !channel.members) {
      return 0;
    }
    const members = channel.members;
    let list;
    if (Array.isArray(members)) {
      list = members;
    } else if (typeof members?.values === 'function') {
      try {
        list = [...members.values()];
      } catch {
        list = [];
      }
    } else if (typeof members?.[Symbol.iterator] === 'function') {
      try {
        list = [...members];
      } catch {
        list = [];
      }
    } else {
      return 0;
    }
    return list.filter((m) => !m?.user?.bot).length;
  }

  function rememberChannel(channel) {
    if (channel?.id) {
      channelById.set(channel.id, channel);
    }
  }

  function findChannel(guild, channelId) {
    if (typeof channelId !== 'string' || channelId.length === 0) {
      return null;
    }
    return guild?.channels?.cache?.get?.(channelId) ?? channelById.get(channelId) ?? null;
  }

  function findChannelById(channelId) {
    if (typeof channelId !== 'string' || channelId.length === 0) {
      return null;
    }
    return channelById.get(channelId) ?? null;
  }

  function getSnapshot(guildId) {
    const state = states.get(guildId);
    if (!state) {
      return {
        connected: false,
        voiceChannelId: null,
        textChannelId: null,
        current: null,
        upcoming: [],
        loop: 'off',
        volume: LIMITS.VOLUME_DEFAULT,
        filter: 'off',
        paused: false,
        position: 0,
        ping: null,
        queueSize: 0,
      };
    }
    const current = state.queue.current;
    let position = state.player?.position ?? 0;
    // Canlı yayın olmayan parçada interpolasyon taşmasını süreye kırp.
    if (current && !isLiveTrack(current)) {
      position = Math.min(Math.max(position, 0), current.duration);
    }
    return {
      connected: true,
      voiceChannelId: state.voiceChannelId,
      textChannelId: state.textChannelId,
      current,
      upcoming: state.queue.upcoming,
      loop: state.queue.loop,
      volume: state.volume,
      filter: state.filter,
      paused: state.paused,
      position,
      ping: state.player?.ping ?? null,
      queueSize: state.queue.size,
    };
  }

  function requirePlayingState(guildId) {
    const state = states.get(guildId);
    if (!state || state.queue.current === null) {
      throw new QueueEmptyError(text.errors.nothingPlaying);
    }
    return state;
  }

  function _refreshNowplaying(state) {
    try {
      const snapshot = getSnapshot(state.guildId);
      nowplayingUi?.refresh({ guildId: state.guildId, track: snapshot.current, snapshot });
    } catch (err) {
      logger.warn({ err, guildId: state.guildId }, 'Now playing kartı güncellenemedi');
    }
  }

  function _clearNowplaying(state) {
    _cancelProgressTimer(state);
    try {
      nowplayingUi?.clear({ guildId: state.guildId });
    } catch (err) {
      logger.warn({ err, guildId: state.guildId }, 'Now playing kartı temizlenemedi');
    }
  }

  async function _startTrack(state, track) {
    state.currentTrackId = track.encoded;
    try {
      await state.player.play(track, {
        volumePercent: state.volume,
        filters: getFilterPreset(state.filter),
        paused: false,
      });
    } catch (err) {
      state.queue.reset();
      state.currentTrackId = null;
      state.paused = false;
      logger.warn({ err, guildId: state.guildId }, 'Parça başlatılamadı');
      _clearNowplaying(state);
      throw new UserError(text.errors.playbackFailed);
    }
    state.paused = false;
    try {
      nowplayingUi?.show({
        guildId: state.guildId,
        channelId: state.textChannelId,
        track,
        snapshot: getSnapshot(state.guildId),
      });
    } catch (err) {
      logger.warn({ err, guildId: state.guildId }, 'Now playing kartı gösterilemedi');
    }
    // Kart ilerleme çubuğu periyodik yenileme: yeni parça için timer planla.
    _scheduleProgressTimer(state);
  }

  async function _skip(state, amount) {
    const actual = Math.min(amount, 1 + state.queue.upcoming.length);
    try {
      await state.player.stop();
    } catch (err) {
      logger.warn({ err, guildId: state.guildId }, 'Parça durdurulamadı');
    }
    const next = state.queue.advanceAfterSkip(actual);
    if (next !== null) {
      await _startTrack(state, next);
    } else {
      state.paused = false;
      state.currentTrackId = null;
      _clearNowplaying(state);
    }
    return { skipped: actual, next, queueSize: state.queue.size };
  }

  function _cancelLeaveTimer(state) {
    if (state.leaveTimer !== null) {
      const id = state.leaveTimer;
      state.leaveTimer = null;
      const pending = leaveTimerIds.get(state.guildId);
      if (pending === id) {
        leaveTimerIds.delete(state.guildId);
      }
      try {
        clearTimer(id);
      } catch (err) {
        logger.warn({ err, guildId: state.guildId }, 'Timer iptal edilemedi');
      }
    }
  }

  /**
   * Now playing ilerleme timer'ını iptal eder (varsa). Guild kilidine girmez.
   * @param {object} state
   * @returns {void}
   */
  function _cancelProgressTimer(state) {
    if (!state || state.progressTimer === null) {
      return;
    }
    const id = state.progressTimer;
    state.progressTimer = null;
    try {
      clearTimer(id);
    } catch (err) {
      logger.warn({ err, guildId: state.guildId }, 'Timer iptal edilemedi');
    }
  }

  /**
   * Now playing kartını `nowplayingUpdateMs` aralıkla yenilemek için timer
   * planlar. Canlı yayın (isStream veya duration<=0) ve paused iken
   * zamanlama yapılmaz; var olan timer önce iptal edilir (tek timer disiplini).
   * Guild kilidine girmez.
   * @param {object} state
   * @returns {void}
   */
  function _scheduleProgressTimer(state) {
    if (!state) {
      return;
    }
    _cancelProgressTimer(state);
    const current = state.queue?.current;
    if (!current || isLiveTrack(current) || state.paused) {
      return;
    }
    let timerId = null;
    const tick = () => {
      // Bayat/iptal edilmiş timer'ın tick'i işlem yapmaz.
      if (state.progressTimer !== timerId) {
        return;
      }
      state.progressTimer = null;
      // state hâlâ aktif ve aynı parça, paused değil, canlı yayın değilse yenile.
      const active = states.get(state.guildId);
      if (!active || active !== state) {
        return;
      }
      const nowCurrent = active.queue?.current;
      if (!nowCurrent || isLiveTrack(nowCurrent) || active.paused) {
        return;
      }
      if (active.currentTrackId !== nowCurrent.encoded) {
        return;
      }
      _refreshNowplaying(state);
      _scheduleProgressTimer(state);
    };
    timerId = setTimer(tick, nowplayingUpdateMs);
    if (!timerId) {
      return;
    }
    if (typeof timerId.unref === 'function') {
      timerId.unref();
    }
    state.progressTimer = timerId;
  }

  function forgetChannel(state) {
    const channelId = state?.voiceChannelId;
    if (typeof channelId !== 'string' || channelId.length === 0) {
      return;
    }
    const stillUsed = [...states.values()].some(
      (other) => other !== state && other.voiceChannelId === channelId,
    );
    if (!stillUsed) {
      channelById.delete(channelId);
    }
  }

  async function _cleanup(state) {
    _cancelLeaveTimer(state);
    _cancelProgressTimer(state);
    state.queue.reset();
    state.currentTrackId = null;
    state.paused = false;
    if (state.player) {
      try {
        if (typeof state.player.stop === 'function') {
          await state.player.stop();
        }
      } catch (err) {
        logger.warn({ err, guildId: state.guildId }, 'Lavalink player durdurulamadı');
      }
      try {
        await state.player.destroy();
      } catch (err) {
        logger.warn({ err, guildId: state.guildId }, 'Lavalink player kapatılamadı');
      }
    }
    _clearNowplaying(state);
    states.delete(state.guildId);
    forgetChannel(state);
  }

  async function _createState(guild, memberChannel, textChannelId) {
    const guildId = guild.id;
    rememberChannel(memberChannel);
    let player;
    try {
      player = await lavalink.join(guildId, guild.shardId ?? 0, memberChannel.id);
    } catch (err) {
      logger.warn({ err, guildId }, 'Lavalink kanalına katılınamadı');
      throw new VoiceError(text.errors.joinFailed);
    }
    const state = {
      guildId,
      player,
      queue: new QueueService(),
      volume: settings.get(guildId).defaultVolume,
      filter: 'off',
      paused: false,
      currentTrackId: null,
      textChannelId,
      voiceChannelId: memberChannel.id,
      leaveTimer: null,
      progressTimer: null,
    };
    states.set(guildId, state);
    await applyChannelQuality(guild, memberChannel);
    return state;
  }

  async function applyChannelQuality(guild, channel) {
    try {
      await voice.applyQualityToChannel(channel, {
        autoMaxBitrate: settings.get(guild.id).maxBitrate,
        botMember: guild.members?.me ?? null,
        logger,
      });
    } catch (err) {
      logger.warn(
        { err, guildId: guild.id, channelId: channel?.id },
        'Ses kanalı kalitesi uygulanamadı',
      );
    }
  }

  async function ensureConnected(guild, memberChannel, textChannelId) {
    return _createState(guild, memberChannel, textChannelId);
  }

  async function enqueueAndStart(state, tracks, { front = false } = {}) {
    const { added, skipped, accepted } = state.queue.enqueueMany(tracks, { front });
    let startedTrack = null;
    if (state.queue.current === null) {
      const first = state.queue.nextTrack();
      if (first !== null) {
        await _startTrack(state, first);
        startedTrack = first;
      }
    }
    // Şarkı çalarken kuyruğa ekleme: karttaki kuyruk sayısını güncelle.
    if (added > 0 && startedTrack === null) {
      _refreshNowplaying(state);
    }
    return { added, skipped, startedTrack, addedTracks: accepted };
  }

  function assertVoiceChannelAccess(guild, member) {
    const memberChannel = member?.voice?.channel ?? null;
    if (!memberChannel) {
      throw new VoiceError(text.errors.notInVoice);
    }
    if (memberChannel.type !== ChannelType.GuildVoice) {
      throw new VoiceError(text.errors.stageChannel);
    }
    const botChannel = guild.members?.me?.voice?.channel ?? null;
    if (botChannel && botChannel.id !== memberChannel.id) {
      throw new VoiceError(text.errors.wrongVoiceChannel);
    }
    return memberChannel;
  }

  async function play({ guild, member, textChannelId, query, next = false }) {
    const memberChannel = assertVoiceChannelAccess(guild, member);

    const parsed = classifyQuery(query);
    let identifier;
    if (parsed.kind === 'search') {
      identifier = `ytsearch:${parsed.query}`;
    } else if (parsed.kind === 'url') {
      identifier = parsed.url;
    } else if (parsed.reason === 'empty') {
      throw new ValidationError(text.errors.emptyQuery);
    } else {
      throw new ValidationError(text.errors.invalidUrl);
    }

    if (parsed.kind === 'url') {
      const verdict = await verifyPublicUrl(parsed.url, { lookup });
      if (!verdict.ok) {
        throw new ValidationError(text.errors.invalidUrl);
      }
    }

    const result = await lavalink.resolve(identifier);
    let tracks;
    if (result?.type === 'playlist') {
      tracks = Array.isArray(result.tracks) ? result.tracks : [];
    } else if (result?.type === 'search' || result?.type === 'track') {
      tracks = (Array.isArray(result.tracks) ? result.tracks : []).slice(0, 1);
    } else {
      tracks = [];
    }
    if (tracks.length === 0) {
      throw new UserError(text.errors.noResults);
    }
    // Parça kopyalarına isteyen üyeyi işle.
    tracks = tracks.map((track) => ({ ...track, requesterId: member.id }));

    return withGuildLock(guild.id, async () => {
      const guildId = guild.id;
      let state = states.get(guildId);
      if (state && state.voiceChannelId !== memberChannel.id) {
        // Ayrı kanalda geçişte eski bağlantı ve kuyruk tamamen bırakılır.
        await leaveGuild(guildId);
        await _cleanup(state);
        state = null;
      }
      if (state) {
        state.textChannelId = textChannelId;
      } else {
        state = await ensureConnected(guild, memberChannel, textChannelId);
      }

      const { added, skipped, startedTrack, addedTracks } = await enqueueAndStart(state, tracks, {
        front: next,
      });
      return {
        added,
        skipped,
        startedTrack,
        addedTracks,
        current: state.queue.current,
        queueSize: state.queue.size,
        // next:true → kuyruğun başına eklendi (1); aksi hâlde kuyruk sırası.
        position: next ? 1 : state.queue.size,
      };
    });
  }

  function getNowplaying(guildId) {
    const snapshot = getSnapshot(guildId);
    if (snapshot.current === null) {
      throw new QueueEmptyError(text.errors.nothingPlaying);
    }
    return snapshot;
  }

  function pause(guildId) {
    return withGuildLock(guildId, async () => {
      const state = requirePlayingState(guildId);
      if (state.paused) {
        return { changed: false, paused: true };
      }
      await state.player.pause(true);
      state.paused = true;
      _cancelProgressTimer(state);
      _refreshNowplaying(state);
      return { changed: true, paused: true };
    });
  }

  function resume(guildId) {
    return withGuildLock(guildId, async () => {
      const state = requirePlayingState(guildId);
      if (!state.paused) {
        return { changed: false, paused: false };
      }
      await state.player.pause(false);
      state.paused = false;
      _scheduleProgressTimer(state);
      _refreshNowplaying(state);
      return { changed: true, paused: false };
    });
  }

  function skip(guildId, amount = 1) {
    if (!Number.isInteger(amount) || amount < 1 || amount > LIMITS.SKIP_MAX) {
      throw new RangeError(
        `skip: 1-${LIMITS.SKIP_MAX} arası tamsayı gerek, alınan: ${String(amount)}`,
      );
    }
    return withGuildLock(guildId, async () => {
      const state = requirePlayingState(guildId);
      return _skip(state, amount);
    });
  }

  function stop(guildId) {
    return withGuildLock(guildId, async () => {
      const state = requirePlayingState(guildId);
      try {
        await state.player.stop();
      } catch (err) {
        logger.warn({ err, guildId }, 'Parça durdurulamadı');
      }
      state.queue.reset();
      state.filter = 'off';
      state.paused = false;
      state.currentTrackId = null;
      try {
        await state.player.applyFilters({}, state.volume);
      } catch (err) {
        logger.warn({ err, guildId }, 'Filtreler temizlenemedi');
      }
      _cancelProgressTimer(state);
      _clearNowplaying(state);
      return { stopped: true };
    });
  }

  function seek(guildId, positionMs) {
    return withGuildLock(guildId, async () => {
      const state = requirePlayingState(guildId);
      const current = state.queue.current;
      if (!current.isSeekable || current.isStream) {
        throw new UserError(text.errors.notSeekable);
      }
      if (!Number.isFinite(positionMs) || positionMs < 0 || positionMs > current.duration) {
        throw new ValidationError(text.errors.invalidDuration);
      }
      await state.player.seek(positionMs);
      // Seek sonrası kart pozisyonunu tazele ve ilerleme timer'ını yeniden kur.
      _refreshNowplaying(state);
      _scheduleProgressTimer(state);
      return { position: positionMs };
    });
  }

  function setVolume(guildId, percent) {
    if (!Number.isInteger(percent) || percent < LIMITS.VOLUME_MIN || percent > LIMITS.VOLUME_MAX) {
      throw new ValidationError(text.errors.invalidVolume);
    }
    return withGuildLock(guildId, async () => {
      const state = requirePlayingState(guildId);
      await state.player.setVolume(percent);
      state.volume = percent;
      _refreshNowplaying(state);
      return { volume: percent };
    });
  }

  function setLoop(guildId, mode) {
    if (!LOOP_MODES.has(mode)) {
      throw new ValidationError(text.errors.invalidLoop);
    }
    return withGuildLock(guildId, async () => {
      const state = requirePlayingState(guildId);
      state.queue.setLoop(mode);
      _refreshNowplaying(state);
      return { loop: state.queue.loop };
    });
  }

  function setFilter(guildId, name) {
    return withGuildLock(guildId, async () => {
      const state = requirePlayingState(guildId);
      let preset;
      try {
        preset = getFilterPreset(name);
      } catch {
        throw new ValidationError(text.errors.invalidFilter);
      }
      await state.player.applyFilters(preset, state.volume);
      state.filter = name;
      _refreshNowplaying(state);
      return { filter: name };
    });
  }

  function shuffle(guildId) {
    return withGuildLock(guildId, async () => {
      const state = requirePlayingState(guildId);
      const count = state.queue.shuffleUpcoming(random);
      _refreshNowplaying(state);
      return { count };
    });
  }

  function remove(guildId, position1) {
    return withGuildLock(guildId, async () => {
      const state = requirePlayingState(guildId);
      if (
        !Number.isInteger(position1) ||
        position1 < 1 ||
        position1 > state.queue.upcoming.length
      ) {
        throw new ValidationError(text.errors.invalidPosition);
      }
      const removed = state.queue.removeAt(position1);
      _refreshNowplaying(state);
      return { removed, remaining: state.queue.upcoming.length };
    });
  }

  function clear(guildId) {
    return withGuildLock(guildId, async () => {
      const state = requirePlayingState(guildId);
      const cleared = state.queue.clearUpcoming();
      _refreshNowplaying(state);
      return { cleared };
    });
  }

  async function handleTrackEnd(guildId, reason, trackId = null) {
    return withGuildLock(guildId, async () => {
      const state = states.get(guildId);
      if (!state) {
        return { ignored: true };
      }
      if (trackId !== null && state.currentTrackId !== trackId) {
        return { ignored: true };
      }
      if (!SKIPPABLE_END_REASONS.has(reason)) {
        return { ignored: true };
      }
      let next;
      if (reason === 'finished') {
        next = state.queue.nextTrack();
      } else {
        logger.warn({ guildId, reason, trackId }, 'Parça yüklenemedi, kuyruk ilerletiliyor');
        next = state.queue.advanceAfterSkip(1);
      }
      if (next !== null) {
        try {
          await _startTrack(state, next);
          return { next, queueSize: state.queue.size };
        } catch (err) {
          logger.warn({ err, guildId }, 'Sonraki parça başlatılamadı');
          return { next: null, queueSize: 0 };
        }
      }
      state.currentTrackId = null;
      _clearNowplaying(state);
      return { next: null, queueSize: 0 };
    });
  }

  async function handleException(guildId, error, trackId = null) {
    return withGuildLock(guildId, async () => {
      const state = states.get(guildId);
      if (!state) {
        return { ignored: true };
      }
      if (trackId !== null && state.currentTrackId !== trackId) {
        return { ignored: true };
      }
      logger.warn({ err: error, guildId, trackId }, 'Lavalink player istisnası');
      if (state.queue.current === null) {
        return { skipped: 0, next: null, queueSize: state.queue.size };
      }
      return _skip(state, 1);
    });
  }

  async function handleStuck(guildId, trackId = null) {
    return withGuildLock(guildId, async () => {
      const state = states.get(guildId);
      if (!state) {
        return { ignored: true };
      }
      if (trackId !== null && state.currentTrackId !== trackId) {
        return { ignored: true };
      }
      logger.warn({ guildId, trackId }, 'Parça takıldı, atlanıyor');
      if (state.queue.current === null) {
        return { skipped: 0, next: null, queueSize: state.queue.size };
      }
      return _skip(state, 1);
    });
  }

  function takeIntentionalLeave(guildId) {
    if (typeof guildId !== 'string' || guildId.length === 0) {
      return false;
    }
    const entry = intentionalLeaves.get(guildId);
    if (!entry) {
      return false;
    }
    if (now() - entry.at > INTENTIONAL_LEAVE_TTL_MS) {
      intentionalLeaves.delete(guildId);
      return false;
    }
    if (entry.count <= 1) {
      intentionalLeaves.delete(guildId);
    } else {
      entry.count -= 1;
    }
    return true;
  }

  function leaveGuild(guildId) {
    const entry = intentionalLeaves.get(guildId);
    if (entry && now() - entry.at <= INTENTIONAL_LEAVE_TTL_MS) {
      entry.count += 1;
    } else {
      intentionalLeaves.set(guildId, { count: 1, at: now() });
    }
    return (async () => {
      try {
        await lavalink.leave(guildId);
      } catch (err) {
        logger.warn({ err, guildId }, 'Bağlantı kapatılamadı');
      }
    })();
  }

  function leaveUnconditional(guildId) {
    return (async () => {
      try {
        await lavalink.leave(guildId);
      } catch (err) {
        logger.warn({ err, guildId }, 'Bağlantı kapatılamadı');
      }
    })();
  }

  async function _leaveAndCleanupUnlocked(guildId) {
    const state = states.get(guildId);
    if (state) {
      await _cleanup(state);
    }
    if (state) {
      await leaveGuild(guildId);
    } else {
      await leaveUnconditional(guildId);
    }
    return { left: state ? true : false };
  }

  async function leaveAndCleanup(guildId) {
    return withGuildLock(guildId, () => _leaveAndCleanupUnlocked(guildId));
  }

  function scheduleLeave(guildId, channelId) {
    // Aynı guild için yalnız bir timer tutulur.
    cancelLeave(guildId);
    const state = states.get(guildId);
    const run = () =>
      withGuildLock(guildId, async () => {
        const s = states.get(guildId);
        if (!s || s.leaveTimer !== timerId) {
          return;
        }
        if (s.voiceChannelId !== channelId) {
          return;
        }
        const channel = findChannelById(channelId);
        if (channel && countNonBotHumans(channel) > 0) {
          return;
        }
        if (settings.get(guildId).stay247) {
          cancelLeave(guildId);
          return;
        }
        return _leaveAndCleanupUnlocked(guildId);
      }).catch((err) => {
        logger.error({ err, guildId }, 'Boş kanal ayrılma timer işlemi hata verdi');
        return undefined;
      });
    const timerId = setTimer(run, emptyLeaveMs);
    if (timerId && typeof timerId.unref === 'function') {
      timerId.unref();
    }
    if (state) {
      state.leaveTimer = timerId;
    } else {
      leaveTimerIds.set(guildId, timerId);
    }
  }

  function cancelLeave(guildId) {
    const state = states.get(guildId);
    if (state && state.leaveTimer !== null) {
      _cancelLeaveTimer(state);
    }
    const pending = leaveTimerIds.get(guildId);
    if (pending !== undefined) {
      leaveTimerIds.delete(guildId);
      try {
        clearTimer(pending);
      } catch (err) {
        logger.warn({ err, guildId }, 'Timer iptal edilemedi');
      }
    }
  }

  function extractVoiceState(state) {
    if (!state || typeof state !== 'object') {
      return null;
    }
    return {
      guildId: state.guild?.id ?? state.guild_id ?? null,
      guild: state.guild ?? null,
      member: state.member ?? null,
      channel: state.channel ?? null,
    };
  }

  function handleVoiceStateUpdate(oldState, newState, botUserId) {
    try {
      const next = extractVoiceState(newState);
      const prev = extractVoiceState(oldState);
      const member = next?.member ?? prev?.member ?? null;
      if (!member) {
        return;
      }
      if (member.id === botUserId) {
        handleBotVoiceStateUpdate(prev, next);
      } else {
        handleHumanVoiceStateUpdate(prev, next);
      }
    } catch (err) {
      logger.error({ err }, 'voiceStateUpdate işlenemedi');
    }
  }

  function handleBotVoiceStateUpdate(prev, next) {
    const guildId = next?.guildId ?? prev?.guildId;
    if (!guildId) {
      return;
    }
    const channel = next?.channel ?? null;
    if (channel) {
      const work = withGuildLock(guildId, async () => {
        const state = states.get(guildId);
        if (!state) {
          return;
        }
        if (state.voiceChannelId === channel.id) {
          return;
        }
        state.voiceChannelId = channel.id;
        rememberChannel(channel);
        await applyChannelQuality(next?.guild ?? null, channel);
        if (countNonBotHumans(channel) === 0 && !settings.get(guildId).stay247) {
          scheduleLeave(guildId, channel.id);
        }
      });
      work.catch((err) => logger.error({ err, guildId }, 'Bot kanal değişimi işlemi hata verdi'));
      return;
    }
    // Bot kanaldan ayrıldı / kanalı yok.
    const hadState = states.has(guildId);
    const cleanupWork = withGuildLock(guildId, async () => {
      const state = states.get(guildId);
      if (state) {
        await _cleanup(state);
      }
    });
    cleanupWork.catch((err) => logger.error({ err, guildId }, 'Bot ayrılması işlemi hata verdi'));
    cleanupWork
      .then(() => {
        if (hadState) {
          return leaveGuild(guildId);
        }
        return leaveUnconditional(guildId);
      })
      .catch((err) => logger.warn({ err, guildId }, 'Bağlantı kapatılamadı'));
  }

  function handleHumanVoiceStateUpdate(prev, next) {
    const guildId = next?.guildId ?? prev?.guildId;
    if (!guildId) {
      return;
    }
    const state = states.get(guildId);
    if (!state) {
      return;
    }
    const channel = next?.channel ?? prev?.channel ?? null;
    if (!channel || channel.id !== state.voiceChannelId) {
      return;
    }
    const humans = countNonBotHumans(channel);
    if (humans === 0 && !settings.get(guildId).stay247) {
      scheduleLeave(guildId, channel.id);
    } else {
      cancelLeave(guildId);
    }
  }

  async function set247({ guild, channelId, enabled }) {
    if (enabled) {
      if (typeof channelId !== 'string' || channelId.trim().length === 0) {
        throw new ValidationError(text.errors.generic);
      }
    }
    const previous = settings.get(guild.id);
    const patch = { stay247: Boolean(enabled) };
    if (enabled) {
      patch.stayChannelId = channelId;
    }
    const row = await settings.update(guild.id, patch);
    const work = withGuildLock(guild.id, async () => {
      if (!enabled) {
        const state = states.get(guild.id);
        if (!state) {
          return;
        }
        const channel = findChannel(guild, state.voiceChannelId);
        if (!channel || countNonBotHumans(channel) > 0) {
          return;
        }
        scheduleLeave(guild.id, state.voiceChannelId);
        return;
      }
      cancelLeave(guild.id);
      let state = states.get(guild.id);
      if (state && state.voiceChannelId !== channelId) {
        await leaveGuild(guild.id);
        await _cleanup(state);
        state = null;
      }
      if (!state) {
        const channel = findChannel(guild, channelId);
        await createIdleState(guild, channelId, channel);
      }
    });
    try {
      await work;
    } catch (err) {
      logger.error({ err, guildId: guild.id }, 'set247 işlemi hata verdi');
      try {
        await settings.update(guild.id, {
          stay247: previous.stay247,
          stayChannelId: previous.stayChannelId,
        });
      } catch (restoreErr) {
        logger.error({ err: restoreErr, guildId: guild.id }, 'set247 ayarı geri alınamadı');
      }
      throw err;
    }
    return row;
  }

  async function createIdleState(guild, channelId, channel = null) {
    const guildId = guild.id;
    let player;
    try {
      player = await lavalink.join(guildId, guild.shardId ?? 0, channelId);
    } catch (err) {
      logger.warn({ err, guildId }, 'Lavalink kanalına katılınamadı');
      throw new VoiceError(text.errors.joinFailed);
    }
    if (channel) {
      rememberChannel(channel);
    }
    const state = {
      guildId,
      player,
      queue: new QueueService(),
      volume: settings.get(guildId).defaultVolume,
      filter: 'off',
      paused: false,
      currentTrackId: null,
      textChannelId: null,
      voiceChannelId: channelId,
      leaveTimer: null,
      progressTimer: null,
    };
    states.set(guildId, state);
    await applyChannelQuality(guild, channel);
    return state;
  }

  async function onClientReady(client) {
    const restored = [];
    const failed = [];
    let rows;
    try {
      rows = await settings.listStay247();
    } catch (err) {
      logger.error({ err }, 'stay247 ayarları okunamadı');
      return { restored, failed };
    }
    for (const row of rows) {
      const guild = client?.guilds?.cache?.get?.(row.guildId) ?? null;
      const channel = guild?.channels?.cache?.get?.(row.stayChannelId) ?? null;
      if (!guild || !channel || !channel.isVoiceBased?.()) {
        failed.push(row.guildId);
        logger.warn({ guildId: row.guildId }, '24/7 kanalı geri yüklenemedi');
        continue;
      }
      if (states.has(row.guildId)) {
        // Duplicate ready: mevcut state korunur.
        continue;
      }
      try {
        await createIdleState(guild, row.stayChannelId, channel);
        restored.push(row.guildId);
      } catch (err) {
        failed.push(row.guildId);
        logger.warn({ err, guildId: row.guildId }, '24/7 kanalı geri yüklenemedi');
      }
    }
    return { restored, failed };
  }

  function handleChannelDeleted(channelId, guildId) {
    // Spec senkron `{ cleaned }` dönüşü istediğinden state mutasyonu kilit dışında
    // senkron yapılır. Mutasyonlar aynı state objesi üzerinde çalışır; map'te bu
    // sırada yeni bir state kurulduysa silme guard'ı onu korur.
    const state = states.get(guildId);
    if (!state || state.voiceChannelId !== channelId) {
      return { cleaned: false };
    }
    if (state.leaveTimer !== null) {
      _cancelLeaveTimer(state);
    }
    _cancelProgressTimer(state);
    state.queue.reset();
    state.currentTrackId = null;
    state.paused = false;
    if (state.player) {
      try {
        if (typeof state.player.stop === 'function') {
          const stopResult = state.player.stop();
          if (stopResult && typeof stopResult.catch === 'function') {
            stopResult.catch((err) => {
              logger.warn({ err, guildId }, 'Lavalink player durdurulamadı');
            });
          }
        }
      } catch (err) {
        logger.warn({ err, guildId }, 'Lavalink player durdurulamadı');
      }
      try {
        const destroyResult = state.player.destroy?.();
        if (destroyResult && typeof destroyResult.catch === 'function') {
          destroyResult.catch((err) => {
            logger.warn({ err, guildId }, 'Lavalink player kapatılamadı');
          });
        }
      } catch (err) {
        logger.warn({ err, guildId }, 'Lavalink player kapatılamadı');
      }
    }
    _clearNowplaying(state);
    if (states.get(state.guildId) === state) {
      states.delete(state.guildId);
    }
    forgetChannel(state);
    // leave best-effort ama senkron dönüş gerektiği için kilit dışında başlatılır.
    void leaveGuild(guildId).catch((err) => logger.warn({ err, guildId }, 'Bağlantı kapatılamadı'));
    return { cleaned: true };
  }

  async function playPlaylist({ guild, member, textChannelId, name }) {
    const memberChannel = assertVoiceChannelAccess(guild, member);
    if (!playlistsService) {
      throw new ValidationError(text.errors.generic);
    }
    const playlist = await playlistsService.get({ userId: member.id, guildId: guild.id, name });
    if (!playlist) {
      throw new NotFoundError(text.errors.playlistNotFound);
    }

    const candidates = [];
    let failed = 0;
    for (const track of playlist.tracks) {
      const parsed = classifyQuery(track.uri);
      if (parsed.kind !== 'url') {
        failed += 1;
        continue;
      }
      const verdict = await verifyPublicUrl(parsed.url, { lookup });
      if (!verdict.ok) {
        failed += 1;
        continue;
      }
      candidates.push({ uri: parsed.url, track });
    }

    // Kilit dışında en fazla 5 eşzamanlı batch ile resolve et.
    const resolved = [];
    for (let i = 0; i < candidates.length; i += RESOLVE_BATCH_SIZE) {
      const batch = candidates.slice(i, i + RESOLVE_BATCH_SIZE);
      await Promise.all(
        batch.map(async (candidate) => {
          try {
            const result = await lavalink.resolve(candidate.uri);
            const tracks = Array.isArray(result?.tracks) ? result.tracks : [];
            const track = tracks[0] ?? null;
            if (!track) {
              failed += 1;
              return;
            }
            resolved.push({ uri: candidate.uri, track });
          } catch {
            failed += 1;
          }
        }),
      );
    }
    if (resolved.length === 0) {
      throw new UserError(text.errors.noResults);
    }

    return withGuildLock(guild.id, async () => {
      let state = states.get(guild.id);
      if (state && state.voiceChannelId !== memberChannel.id) {
        await leaveGuild(guild.id);
        await _cleanup(state);
        state = null;
      }
      if (state) {
        state.textChannelId = textChannelId;
      } else {
        state = await ensureConnected(guild, memberChannel, textChannelId);
      }
      // Playlist kaydından gelen parçaların kopyalarına isteyen üyeyi işle.
      const tracks = resolved.map((entry) => ({ ...entry.track, requesterId: member.id }));
      const { added, skipped, startedTrack, addedTracks } = await enqueueAndStart(state, tracks);
      return { name, added, skipped, failed, startedTrack, addedTracks };
    });
  }

  async function handleClosed(guildId) {
    if (takeIntentionalLeave(guildId)) {
      return { ignored: true };
    }
    return withGuildLock(guildId, async () => {
      const state = states.get(guildId);
      if (!state) {
        return { ignored: true };
      }
      await _cleanup(state);
      return { ignored: false };
    });
  }

  function getStats() {
    let activeTracks = 0;
    let queuedTracks = 0;
    for (const state of states.values()) {
      if (state.queue.current !== null) {
        activeTracks += 1;
      }
      queuedTracks += state.queue.upcoming.length;
    }
    return { connectedGuilds: states.size, activeTracks, queuedTracks };
  }

  function destroy() {
    for (const unsubscribe of subscriptions.splice(0)) {
      try {
        unsubscribe();
      } catch (err) {
        logger.warn({ err }, 'Lavalink aboneliği bırakılamadı');
      }
    }
    for (const state of states.values()) {
      _cancelLeaveTimer(state);
      _cancelProgressTimer(state);
    }
    for (const id of [...leaveTimerIds.values()]) {
      try {
        clearTimer(id);
      } catch (err) {
        logger.warn({ err }, 'Timer iptal edilemedi');
      }
    }
    leaveTimerIds.clear();
    intentionalLeaves.clear();
    channelById.clear();
  }

  function subscribe(event, run) {
    subscriptions.push(
      lavalink.on(event, (payload) => {
        run(payload).catch((err) =>
          logger.error({ err, guildId: payload?.guildId }, 'Müzik olayı işlenemedi'),
        );
      }),
    );
  }

  subscribe('end', (payload) =>
    handleTrackEnd(payload.guildId, payload.reason, payload.trackId ?? null),
  );
  subscribe('exception', (payload) =>
    handleException(payload.guildId, payload.error, payload.trackId ?? null),
  );
  subscribe('stuck', (payload) => handleStuck(payload.guildId, payload.trackId ?? null));
  subscribe('closed', (payload) =>
    payload?.guildId ? handleClosed(payload.guildId) : Promise.resolve({ ignored: true }),
  );

  return {
    play,
    getSnapshot,
    getStats,
    nowplaying: getNowplaying,
    pause,
    resume,
    skip,
    stop,
    seek,
    setVolume,
    setLoop,
    setFilter,
    shuffle,
    remove,
    clear,
    handleTrackEnd,
    handleException,
    handleStuck,
    handleClosed,
    leaveAndCleanup,
    handleVoiceStateUpdate,
    set247,
    onClientReady,
    playPlaylist,
    handleChannelDeleted,
    destroy,
  };
}
